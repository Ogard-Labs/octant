// Push delivery to Apple (APNs) and Google (FCM) with the signing account's own
// credentials: from an Octant host that holds them, and from the notification
// service of an Octant Connect.
//
// A readable message is only ever a `CheckedPushMessageV2` (branded by the
// domain push builder after the host-side secret check). A sealed alert has no
// readable text at all. The only origins this module reaches are APNs
// (production or sandbox, and Apple's two channel-management hosts for Live
// Activities), Google's OAuth token service, and FCM v1. None is read from a
// credential file or a request. Redirects are refused and every call has a
// 10-second timeout.
//
// A Live Activity the host starts by push is followed over an Apple broadcast
// channel the host makes for that one phone. The start push names the channel,
// so the card is updated and ended without the app running or the phone
// unlocked. Apple does not start an activity from a broadcast, so the start is
// an ordinary push to the phone's push-to-start token.

import { createPrivateKey, sign } from "node:crypto";
import { connect, constants as http2Constants } from "node:http2";
import {
  REMOTE_PUSH_PLACEHOLDER_ALERT,
  type HubDirectPushEnvironment,
  type LiveStatusV1,
  type PushAlertV2,
  type RemotePushFailureReason,
  type RemotePushPlatform,
  type RemotePushUrgency,
  type SealedPushTextV1,
} from "@octant/contracts";
import {
  liveStatusSummary,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";

/** The only hosts a direct send reaches. */
export const DIRECT_PUSH_ORIGINS = {
  apnsProduction: "https://api.push.apple.com",
  apnsDevelopment: "https://api.sandbox.push.apple.com",
  /** Where a Live Activity broadcast channel is made and deleted. Sends to it go to the two above. */
  apnsChannelsProduction: "https://api-manage-broadcast.push.apple.com:2196",
  apnsChannelsDevelopment: "https://api-manage-broadcast.sandbox.push.apple.com:2195",
  googleTokenService: "https://oauth2.googleapis.com",
  fcm: "https://fcm.googleapis.com",
} as const;

const SEND_TIMEOUT_MS = 10_000;
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
/** Apple refuses a provider token older than an hour and a new one more often than every twenty minutes. */
const APNS_TOKEN_LIFETIME_MS = 45 * 60_000;
const LIVE_ACTIVITY_WIDGET_NAME = "AgentActivity";
/** The Swift type a push-started activity is made of (`AgentActivityAttributes.swift`). */
const LIVE_ACTIVITY_ATTRIBUTES_TYPE = "AgentActivityAttributes";
/**
 * How long Apple keeps a channel's latest message for a phone that was out of
 * reach. Apple stores it for at most eight hours; this stays inside that.
 */
const BROADCAST_STORE_SECONDS = 8 * 3_600 - 300;
/** A channel id is Apple's own base64 text and travels in a header. */
const CHANNEL_ID_PATTERN = /^[A-Za-z0-9+/=_-]{1,512}$/;
/** A bundle id becomes a path segment of the channel requests. */
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9.-]{1,255}$/;

export interface AppleCredential {
  readonly keyId: string;
  readonly teamId: string;
  readonly bundleId: string;
  /** PKCS #8 PEM of the `.p8` key. */
  readonly privateKey: string;
}

export interface GoogleCredential {
  readonly clientEmail: string;
  readonly privateKey: string;
  readonly projectId: string;
}

/** The platform credentials this host holds; undefined when it holds none. Read before every send. */
export interface DirectPushCredentialSource {
  readonly apple: () => Promise<AppleCredential | undefined>;
  readonly google: () => Promise<GoogleCredential | undefined>;
}

export type DirectPushSendOutcome =
  /** The platform accepted the notification. */
  | "accepted"
  /** The platform refused the token as gone: the app was removed or the token replaced. */
  | "destination-gone"
  /** The platform did not take it, or could not be reached. */
  | "failed"
  /** This host holds no credential for that platform. */
  | "unavailable";

/** An alert as the notification service has it: everything it says is sealed, or it says nothing. */
export interface SealedPushAlertInput {
  readonly platform: RemotePushPlatform;
  readonly token: string;
  readonly collapseId: string;
  readonly urgency: RemotePushUrgency;
  readonly sealed?: SealedPushTextV1 | undefined;
}

/** The outcome with, for a failure, the closed reason it can name. */
export type DirectPushSendResult =
  | { readonly outcome: Exclude<DirectPushSendOutcome, "failed">; readonly reason?: undefined }
  | { readonly outcome: "failed"; readonly reason: RemotePushFailureReason };

export interface DirectPushSendInput {
  readonly platform: RemotePushPlatform;
  /** The phone's APNs hex token or FCM registration token. */
  readonly token: string;
  readonly message: CheckedPushMessageV2;
  /** Recheck the sender switch and any pending request after credential and token lookups. */
  readonly requestCurrent?: () => boolean;
}

/**
 * A Live Activity broadcast channel as the host keeps it. A channel exists in
 * one Apple environment under one app, so it is used and deleted only there.
 */
export interface LiveActivityChannel {
  readonly id: string;
  readonly environment: HubDirectPushEnvironment;
  readonly bundleId: string;
}

/** Why Apple did not take a channel request, beyond the reasons a send can name. */
export type LiveActivityChannelFailureReason =
  | RemotePushFailureReason
  /** The app's push topic has no Broadcast capability; it is switched on in the developer account. */
  | "apns-broadcast-not-enabled"
  /** The app already has as many channels as Apple allows. */
  | "apns-channel-limit";

export type LiveActivityChannelCreateResult =
  | { readonly outcome: "created"; readonly channel: LiveActivityChannel }
  | { readonly outcome: "unavailable" }
  | { readonly outcome: "failed"; readonly reason: LiveActivityChannelFailureReason };

export type LiveActivityChannelRemoveOutcome =
  /** The channel does not exist at Apple any more, or this key can never delete it. */
  | "removed"
  /** Apple did not answer or asked to wait; try again later. */
  | "failed"
  | "unavailable";

export type LiveActivityChannelSendResult =
  | { readonly outcome: "accepted" }
  /** The channel is gone at Apple, or was made under another app or environment. */
  | { readonly outcome: "channel-gone" }
  /** A start only: the phone's push-to-start token is no longer valid. */
  | { readonly outcome: "destination-gone" }
  | { readonly outcome: "unavailable" }
  | { readonly outcome: "failed"; readonly reason: LiveActivityChannelFailureReason };

export interface LiveActivityChannelSender {
  readonly create: () => Promise<LiveActivityChannelCreateResult>;
  readonly remove: (channel: LiveActivityChannel) => Promise<LiveActivityChannelRemoveOutcome>;
  /** Starts the phone's activity and subscribes it to the channel, in one push to its push-to-start token. */
  readonly start: (input: {
    readonly token: string;
    readonly channel: LiveActivityChannel;
    readonly message: CheckedPushMessageV2;
  }) => Promise<LiveActivityChannelSendResult>;
  /** Updates or ends the activity that follows the channel. */
  readonly broadcast: (input: {
    readonly channel: LiveActivityChannel;
    readonly message: CheckedPushMessageV2;
  }) => Promise<LiveActivityChannelSendResult>;
}

export interface DirectPushSender {
  readonly send: (input: DirectPushSendInput) => Promise<DirectPushSendOutcome>;
  /** The same send, naming why a failure failed. */
  readonly sendDetailed: (input: DirectPushSendInput) => Promise<DirectPushSendResult>;
  /** Sends the fixed placeholder, with the words sealed to the phone beside it. */
  readonly sendSealed: (input: SealedPushAlertInput) => Promise<DirectPushSendResult>;
  readonly liveActivityChannels: LiveActivityChannelSender;
}

const failed = (reason: RemotePushFailureReason): DirectPushSendResult => ({
  outcome: "failed",
  reason,
});

/** Apple's words for a channel it does not know. */
function isChannelGone(reason: string | undefined): boolean {
  return reason === "ChannelNotRegistered" || reason === "BadChannelId";
}

function channelFailureReason(
  status: number,
  reason: string | undefined,
): LiveActivityChannelFailureReason {
  if (reason === "FeatureNotEnabled") return "apns-broadcast-not-enabled";
  if (reason === "CannotCreateChannelConfig") return "apns-channel-limit";
  return appleFailureReason(status, reason);
}

/** Apple's status and reason word, read as the one closed reason that tells the person what to fix. */
function appleFailureReason(status: number, reason: string | undefined): RemotePushFailureReason {
  if (status === 429 || reason === "TooManyRequests") return "platform-throttled";
  // A development token sent to production answers 400 BadDeviceToken, the same as a damaged one.
  if (reason === "BadDeviceToken") return "apns-wrong-environment";
  if (
    reason === "DeviceTokenNotForTopic" ||
    reason === "TopicDisallowed" ||
    reason === "BadTopic"
  ) {
    return "apns-wrong-topic";
  }
  if (
    status === 403 &&
    (reason === "InvalidProviderToken" ||
      reason === "ExpiredProviderToken" ||
      reason === "MissingProviderToken")
  ) {
    return "apns-key-refused";
  }
  return "platform-failed";
}

function googleFailureReason(
  status: number,
  errorCode: string | undefined,
): RemotePushFailureReason {
  if (status === 429 || errorCode === "QUOTA_EXCEEDED") return "platform-throttled";
  if (errorCode === "SENDER_ID_MISMATCH") return "fcm-sender-mismatch";
  if (errorCode === "THIRD_PARTY_AUTH_ERROR" || status === 401) return "fcm-auth-refused";
  return "platform-failed";
}

export interface DirectPushSenderOptions {
  readonly credentials: DirectPushCredentialSource;
  readonly environment: () => HubDirectPushEnvironment;
  readonly now: () => number;
  /** Tests point these at local stand-ins; no setting or request can. */
  readonly origins?: Partial<Record<keyof typeof DIRECT_PUSH_ORIGINS, string>>;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/**
 * The action the phone offers on an alert, as a closed word. Both only open the
 * thread after unlock, so the notification stays awareness and never authority;
 * the other kinds offer none.
 */
function alertActionCategory(kind: PushAlertV2["kind"]): "review" | "reply" | undefined {
  if (kind === "approval-needed") return "review";
  if (kind === "waiting" || kind === "completion") return "reply";
  return undefined;
}

function buildApnsAlertRequest(
  credential: AppleCredential,
  jwt: string,
  alert: PushAlertV2,
): { readonly headers: Record<string, string>; readonly body: string } {
  const octant: Record<string, string | number> = {
    v: alert.version,
    kind: alert.kind,
    hostId: String(alert.hostId),
    ...(alert.threadId === undefined ? {} : { threadId: alert.threadId }),
    ...(alert.mode === undefined ? {} : { mode: alert.mode }),
  };
  const category = alertActionCategory(alert.kind);
  return {
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": credential.bundleId,
      "apns-push-type": "alert",
      "apns-priority": alert.urgency === "high" ? "10" : "5",
      "apns-collapse-id": alert.collapseId,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      aps: {
        alert: { title: alert.title, body: alert.body },
        "thread-id": String(alert.hostId),
        "mutable-content": 1,
        ...(category === undefined ? {} : { category }),
      },
      octant,
    }),
  };
}

/**
 * The placeholder is what Apple, and a phone that cannot open the words, show.
 * The phone's own extension replaces it, and adds the thread and the actions,
 * so nothing here says what the alert is about.
 */
function buildApnsSealedRequest(
  credential: AppleCredential,
  jwt: string,
  alert: SealedPushAlertInput,
): { readonly headers: Record<string, string>; readonly body: string } {
  return {
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": credential.bundleId,
      "apns-push-type": "alert",
      "apns-priority": alert.urgency === "high" ? "10" : "5",
      "apns-collapse-id": alert.collapseId,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      aps: { alert: REMOTE_PUSH_PLACEHOLDER_ALERT, "mutable-content": 1 },
      ...(alert.sealed === undefined ? {} : { octant: sealedFields(alert.sealed) }),
    }),
  };
}

function sealedFields(sealed: SealedPushTextV1) {
  return { v: 3, key: sealed.encapsulatedKey, text: sealed.ciphertext } as const;
}

/**
 * The `aps` body of a Live Activity push. A start also carries what Apple
 * needs to make the activity: its attributes, and an alert whose two lines are
 * the checked computer name and the closed summary of the counts. Naming a
 * channel subscribes the new activity to it.
 */
function liveActivityAps(
  liveStatus: LiveStatusV1,
  startChannel?: LiveActivityChannel,
): Record<string, unknown> {
  const timestamp = Math.floor(Date.parse(liveStatus.occurredAt) / 1_000);
  const staleDate = Math.floor(Date.parse(liveStatus.staleAt) / 1_000);
  const contentState = {
    name: LIVE_ACTIVITY_WIDGET_NAME,
    props: {
      v: liveStatus.version,
      hostId: String(liveStatus.hostId),
      computerName: liveStatus.computerName,
      counts: liveStatus.counts,
      rows: liveStatus.rows,
      sequence: liveStatus.sequence,
      occurredAt: liveStatus.occurredAt,
      staleAt: liveStatus.staleAt,
    },
  };
  return {
    timestamp,
    event: liveStatus.event,
    "content-state": contentState,
    ...(liveStatus.event === "end" ? { "dismissal-date": timestamp } : { "stale-date": staleDate }),
    ...(liveStatus.event === "start"
      ? {
          "attributes-type": LIVE_ACTIVITY_ATTRIBUTES_TYPE,
          attributes: { hostId: String(liveStatus.hostId) },
          alert: { title: liveStatus.computerName, body: liveStatusSummary(liveStatus.counts) },
          ...(startChannel === undefined ? {} : { "input-push-channel": startChannel.id }),
        }
      : {}),
  };
}

/**
 * The `aps` body this host sends for a checked live-status message, as the
 * phone's own decoding tests read it. Undefined for an alert.
 */
export function liveActivityApsOf(
  message: CheckedPushMessageV2,
  startChannel?: LiveActivityChannel,
): Record<string, unknown> | undefined {
  return message.type === "live-status"
    ? liveActivityAps(message.liveStatus, startChannel)
    : undefined;
}

/** A start is the one push that makes a card appear, so Apple is asked to deliver it at once. */
function liveActivityPriority(liveStatus: LiveStatusV1): "10" | "5" {
  return liveStatus.event === "start" || liveStatus.urgency === "high" ? "10" : "5";
}

function buildApnsLiveActivityRequest(
  credential: AppleCredential,
  jwt: string,
  liveStatus: LiveStatusV1,
  startChannel?: LiveActivityChannel,
): { readonly headers: Record<string, string>; readonly body: string } {
  return {
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": `${credential.bundleId}.push-type.liveactivity`,
      "apns-push-type": "liveactivity",
      "apns-priority": liveActivityPriority(liveStatus),
      // Apple holds a push with no expiration for a phone out of reach, for
      // days. A start that late would put up a card for work long over, on a
      // channel that may be gone. It is good only while its state is current.
      ...(liveStatus.event === "start"
        ? { "apns-expiration": String(Math.floor(Date.parse(liveStatus.staleAt) / 1_000)) }
        : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify({ aps: liveActivityAps(liveStatus, startChannel) }),
  };
}

/**
 * A broadcast names its channel in a header and the app in the path, so it
 * carries no topic. Apple keeps the latest message for a phone out of reach
 * until the expiration, which is how a card still ends when the phone returns.
 */
function buildApnsBroadcastRequest(
  jwt: string,
  channel: LiveActivityChannel,
  liveStatus: LiveStatusV1,
): { readonly headers: Record<string, string>; readonly body: string } {
  const timestamp = Math.floor(Date.parse(liveStatus.occurredAt) / 1_000);
  return {
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-channel-id": channel.id,
      "apns-push-type": "liveactivity",
      "apns-priority": liveActivityPriority(liveStatus),
      "apns-expiration": String(timestamp + BROADCAST_STORE_SECONDS),
      "content-type": "application/json",
    },
    body: JSON.stringify({ aps: liveActivityAps(liveStatus) }),
  };
}

function buildFcmAlertBody(token: string, alert: PushAlertV2): string {
  const category = alertActionCategory(alert.kind);
  const data: Record<string, string> = {
    v: String(alert.version),
    kind: alert.kind,
    hostId: String(alert.hostId),
    ...(alert.threadId === undefined ? {} : { threadId: alert.threadId }),
    ...(alert.mode === undefined ? {} : { mode: alert.mode }),
    title: alert.title,
    body: alert.body,
    ...(category === undefined ? {} : { category }),
  };
  return JSON.stringify({
    message: {
      token,
      data,
      android: {
        collapse_key: alert.collapseId,
        priority: alert.urgency === "high" ? "HIGH" : "NORMAL",
      },
    },
  });
}

function buildFcmSealedBody(alert: SealedPushAlertInput): string {
  const fields = alert.sealed === undefined ? undefined : sealedFields(alert.sealed);
  return JSON.stringify({
    message: {
      token: alert.token,
      data: { v: "3", ...(fields === undefined ? {} : { key: fields.key, text: fields.text }) },
      android: {
        collapse_key: alert.collapseId,
        priority: alert.urgency === "high" ? "HIGH" : "NORMAL",
      },
    },
  });
}

function buildFcmLiveStatusBody(token: string, liveStatus: LiveStatusV1): string {
  // Android live-status messages carry no collapse_key: collapsible messages
  // are throttled by FCM to a burst of 20 then 1 per 3 minutes.
  return JSON.stringify({
    message: {
      token,
      data: {
        v: "2",
        type: "live-status",
        hostId: String(liveStatus.hostId),
        payload: JSON.stringify(liveStatus),
      },
      android: {
        priority: liveStatus.urgency === "high" ? "HIGH" : "NORMAL",
      },
    },
  });
}

export function createDirectPushSender(options: DirectPushSenderOptions): DirectPushSender {
  const origins = { ...DIRECT_PUSH_ORIGINS, ...options.origins };
  const timeoutMs = options.timeoutMs ?? SEND_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? fetch;
  let appleToken:
    | { readonly jwt: string; readonly madeAt: number; readonly keyId: string }
    | undefined;
  let googleToken:
    | { readonly accessToken: string; readonly expiresAt: number; readonly email: string }
    | undefined;

  /** The provider token for this key, made anew when the key changed or the token aged. */
  const appleJwt = (credential: AppleCredential): string | undefined => {
    const now = options.now();
    if (
      appleToken === undefined ||
      appleToken.keyId !== credential.keyId ||
      now - appleToken.madeAt >= APNS_TOKEN_LIFETIME_MS
    ) {
      const jwt = appleProviderToken(credential, now);
      if (jwt === undefined) return undefined;
      appleToken = { jwt, madeAt: now, keyId: credential.keyId };
    }
    return appleToken.jwt;
  };

  const apnsOrigin = (environment: HubDirectPushEnvironment): string =>
    environment === "development" ? origins.apnsDevelopment : origins.apnsProduction;
  const channelsOrigin = (environment: HubDirectPushEnvironment): string =>
    environment === "development"
      ? origins.apnsChannelsDevelopment
      : origins.apnsChannelsProduction;

  const sendApple = async (
    input: Pick<DirectPushSendInput, "token" | "requestCurrent">,
    build: (
      credential: AppleCredential,
      jwt: string,
    ) => { readonly headers: Record<string, string>; readonly body: string },
  ): Promise<DirectPushSendResult> => {
    const credential = await options.credentials.apple();
    if (credential === undefined || input.requestCurrent?.() === false)
      return { outcome: "unavailable" };
    // The token is a path segment: only what Apple issues (hexadecimal) may reach it.
    if (!/^[0-9a-fA-F]{1,512}$/.test(input.token)) return { outcome: "destination-gone" };
    const jwt = appleJwt(credential);
    if (jwt === undefined) return failed("apns-key-unreadable");
    const built = build(credential, jwt);
    const answer = await appleRequest({
      origin: apnsOrigin(options.environment()),
      path: `/3/device/${input.token.toLowerCase()}`,
      headers: built.headers,
      body: built.body,
      timeoutMs,
    });
    if (answer === undefined) return failed("platform-unreachable");
    if (answer.status === 200) return { outcome: "accepted" };
    if (answer.status === 403) appleToken = undefined;
    // Only 410 means the phone unregistered. APNs also answers 400 BadDeviceToken for a
    // development token sent to production; clearing the registration then would outlive
    // fixing the environment setting.
    if (answer.status === 410) return { outcome: "destination-gone" };
    return failed(appleFailureReason(answer.status, answer.reason));
  };

  /** Whether a stored channel id and bundle could have come from Apple, wherever it was made. */
  const channelWellFormed = (channel: LiveActivityChannel): boolean =>
    CHANNEL_ID_PATTERN.test(channel.id) && BUNDLE_ID_PATTERN.test(channel.bundleId);
  /** Whether a stored channel belongs to the app and environment this host sends with now. */
  const channelFits = (channel: LiveActivityChannel, credential: AppleCredential): boolean =>
    channel.environment === options.environment() &&
    channel.bundleId === credential.bundleId &&
    CHANNEL_ID_PATTERN.test(channel.id);

  const liveActivityChannels: LiveActivityChannelSender = {
    async create() {
      const credential = await options.credentials.apple();
      if (credential === undefined) return { outcome: "unavailable" };
      if (!BUNDLE_ID_PATTERN.test(credential.bundleId)) {
        return { outcome: "failed", reason: "apns-wrong-topic" };
      }
      const jwt = appleJwt(credential);
      if (jwt === undefined) return { outcome: "failed", reason: "apns-key-unreadable" };
      const environment = options.environment();
      const answer = await appleRequest({
        origin: channelsOrigin(environment),
        path: `/1/apps/${credential.bundleId}/channels`,
        headers: { authorization: `bearer ${jwt}`, "content-type": "application/json" },
        // Apple keeps the latest message, so a phone that was out of reach
        // still catches up, or ends its card, when it returns.
        body: JSON.stringify({ "message-storage-policy": 1, "push-type": "LiveActivity" }),
        timeoutMs,
      });
      if (answer === undefined) return { outcome: "failed", reason: "platform-unreachable" };
      if (answer.status === 403) appleToken = undefined;
      if (
        (answer.status === 201 || answer.status === 200) &&
        answer.channelId !== undefined &&
        CHANNEL_ID_PATTERN.test(answer.channelId)
      ) {
        return {
          outcome: "created",
          channel: { id: answer.channelId, environment, bundleId: credential.bundleId },
        };
      }
      // A success without a usable id is no channel this host can address.
      if (answer.status === 201 || answer.status === 200) {
        return { outcome: "failed", reason: "platform-failed" };
      }
      return { outcome: "failed", reason: channelFailureReason(answer.status, answer.reason) };
    },

    async remove(channel) {
      const credential = await options.credentials.apple();
      if (credential === undefined) return "unavailable";
      // A stored id or bundle that could not have come from Apple names nothing to delete.
      if (!channelWellFormed(channel)) return "removed";
      const jwt = appleJwt(credential);
      if (jwt === undefined) return "failed";
      const answer = await appleRequest({
        // A channel is deleted where it was made, whatever this host sends to now.
        origin: channelsOrigin(channel.environment),
        method: "DELETE",
        path: `/1/apps/${channel.bundleId}/channels`,
        headers: { authorization: `bearer ${jwt}`, "apns-channel-id": channel.id },
        timeoutMs,
      });
      if (answer === undefined) return "failed";
      if (answer.status === 403) {
        appleToken = undefined;
        return "failed";
      }
      if (answer.status === 429 || answer.status >= 500) return "failed";
      // Deleted, already gone, or refused in a way a later try cannot change.
      return "removed";
    },

    async start({ token, channel, message }) {
      if (message.type !== "live-status" || message.liveStatus.event !== "start") {
        return { outcome: "failed", reason: "platform-failed" };
      }
      const credential = await options.credentials.apple();
      if (credential === undefined) return { outcome: "unavailable" };
      if (!channelFits(channel, credential)) return { outcome: "channel-gone" };
      if (!/^[0-9a-fA-F]{1,512}$/.test(token)) return { outcome: "destination-gone" };
      const jwt = appleJwt(credential);
      if (jwt === undefined) return { outcome: "failed", reason: "apns-key-unreadable" };
      const built = buildApnsLiveActivityRequest(credential, jwt, message.liveStatus, channel);
      const answer = await appleRequest({
        origin: apnsOrigin(channel.environment),
        path: `/3/device/${token.toLowerCase()}`,
        headers: built.headers,
        body: built.body,
        timeoutMs,
      });
      if (answer === undefined) return { outcome: "failed", reason: "platform-unreachable" };
      if (answer.status === 200) return { outcome: "accepted" };
      if (answer.status === 403) appleToken = undefined;
      if (answer.status === 410) return { outcome: "destination-gone" };
      if (isChannelGone(answer.reason)) return { outcome: "channel-gone" };
      return { outcome: "failed", reason: channelFailureReason(answer.status, answer.reason) };
    },

    async broadcast({ channel, message }) {
      // Apple starts no activity from a broadcast; a start is a push to the phone.
      if (message.type !== "live-status" || message.liveStatus.event === "start") {
        return { outcome: "failed", reason: "platform-failed" };
      }
      const credential = await options.credentials.apple();
      if (credential === undefined) return { outcome: "unavailable" };
      // An end takes a card back, so like a deletion it goes where the channel
      // was made, whatever this host sends with now. An update goes only on a
      // channel of the app and environment this host sends with now.
      const addressable =
        message.liveStatus.event === "end"
          ? channelWellFormed(channel)
          : channelFits(channel, credential);
      if (!addressable) return { outcome: "channel-gone" };
      const jwt = appleJwt(credential);
      if (jwt === undefined) return { outcome: "failed", reason: "apns-key-unreadable" };
      const built = buildApnsBroadcastRequest(jwt, channel, message.liveStatus);
      const answer = await appleRequest({
        origin: apnsOrigin(channel.environment),
        path: `/4/broadcasts/apps/${channel.bundleId}`,
        headers: built.headers,
        body: built.body,
        timeoutMs,
      });
      if (answer === undefined) return { outcome: "failed", reason: "platform-unreachable" };
      if (answer.status === 200) return { outcome: "accepted" };
      if (answer.status === 403) appleToken = undefined;
      if (isChannelGone(answer.reason)) return { outcome: "channel-gone" };
      return { outcome: "failed", reason: channelFailureReason(answer.status, answer.reason) };
    },
  };

  const googleAccessToken = async (credential: GoogleCredential): Promise<string | undefined> => {
    const now = options.now();
    if (
      googleToken !== undefined &&
      googleToken.email === credential.clientEmail &&
      googleToken.expiresAt - 60_000 > now
    ) {
      return googleToken.accessToken;
    }
    const assertion = signedJwt(
      "RS256",
      { alg: "RS256", typ: "JWT" },
      {
        iss: credential.clientEmail,
        scope: FCM_SCOPE,
        aud: `${DIRECT_PUSH_ORIGINS.googleTokenService}/token`,
        iat: Math.floor(now / 1_000),
        exp: Math.floor(now / 1_000) + 3_600,
      },
      credential.privateKey,
    );
    if (assertion === undefined) return undefined;
    try {
      const response = await fetchImpl(`${origins.googleTokenService}/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status !== 200) return undefined;
      const answer: unknown = await response.json();
      if (typeof answer !== "object" || answer === null) return undefined;
      const accessToken = "access_token" in answer ? answer.access_token : undefined;
      const lifetime = "expires_in" in answer ? answer.expires_in : undefined;
      if (typeof accessToken !== "string" || accessToken === "") return undefined;
      googleToken = {
        accessToken,
        email: credential.clientEmail,
        expiresAt: now + (typeof lifetime === "number" ? lifetime * 1_000 : 3_000_000),
      };
      return accessToken;
    } catch {
      return undefined;
    }
  };

  const sendGoogle = async (
    input: Pick<DirectPushSendInput, "requestCurrent">,
    body: string,
  ): Promise<DirectPushSendResult> => {
    const credential = await options.credentials.google();
    if (credential === undefined || input.requestCurrent?.() === false)
      return { outcome: "unavailable" };
    const accessToken = await googleAccessToken(credential);
    if (input.requestCurrent?.() === false) return { outcome: "unavailable" };
    if (accessToken === undefined) return failed("fcm-token-refused");
    try {
      const response = await fetchImpl(
        `${origins.fcm}/v1/projects/${credential.projectId}/messages:send`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
          },
          body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (response.status === 200) return { outcome: "accepted" };
      if (response.status === 401) googleToken = undefined;
      // 404 is FCM's answer for a registration token that is no longer valid.
      if (response.status === 404) return { outcome: "destination-gone" };
      return failed(googleFailureReason(response.status, await fcmErrorCode(response)));
    } catch {
      return failed("platform-unreachable");
    }
  };

  const sendDetailed = (input: DirectPushSendInput): Promise<DirectPushSendResult> => {
    const { message, token } = input;
    if (input.platform === "ios") {
      return sendApple(input, (credential, jwt) =>
        message.type === "alert"
          ? buildApnsAlertRequest(credential, jwt, message.alert)
          : buildApnsLiveActivityRequest(credential, jwt, message.liveStatus),
      );
    }
    return sendGoogle(
      input,
      message.type === "alert"
        ? buildFcmAlertBody(token, message.alert)
        : buildFcmLiveStatusBody(token, message.liveStatus),
    );
  };

  const sendSealed = (input: SealedPushAlertInput): Promise<DirectPushSendResult> =>
    input.platform === "ios"
      ? sendApple({ token: input.token }, (credential, jwt) =>
          buildApnsSealedRequest(credential, jwt, input),
        )
      : sendGoogle({}, buildFcmSealedBody(input));

  return {
    send: async (input) => (await sendDetailed(input)).outcome,
    sendDetailed,
    sendSealed,
    liveActivityChannels,
  };
}

/**
 * FCM's own error code, read from the `google.firebase.fcm.v1.FcmError` detail
 * (`SENDER_ID_MISMATCH`, `QUOTA_EXCEEDED`, …), else the generic `error.status`
 * word. FCM documents its codes only in that detail; `error.status` carries
 * Google's generic word (`PERMISSION_DENIED`), so reading it alone never saw a
 * sender mismatch. Nothing else of the answer is kept.
 */
async function fcmErrorCode(response: Response): Promise<string | undefined> {
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed !== "object" || parsed === null || !("error" in parsed)) return undefined;
    const error = parsed.error;
    if (typeof error !== "object" || error === null) return undefined;
    if ("details" in error && Array.isArray(error.details)) {
      for (const detail of error.details as ReadonlyArray<unknown>) {
        if (
          typeof detail === "object" &&
          detail !== null &&
          "@type" in detail &&
          detail["@type"] === "type.googleapis.com/google.firebase.fcm.v1.FcmError" &&
          "errorCode" in detail &&
          typeof detail.errorCode === "string"
        ) {
          return detail.errorCode;
        }
      }
    }
    return "status" in error && typeof error.status === "string" ? error.status : undefined;
  } catch {
    return undefined;
  }
}

/** A parsed credential file, or undefined when it is not one this code can sign with. */
export function parseAppleCredential(stored: string): AppleCredential | undefined {
  try {
    const value: unknown = JSON.parse(stored);
    if (typeof value !== "object" || value === null) return undefined;
    const { keyId, teamId, bundleId, privateKey } = value as Record<string, unknown>;
    if (
      typeof keyId !== "string" ||
      typeof teamId !== "string" ||
      typeof bundleId !== "string" ||
      typeof privateKey !== "string"
    ) {
      return undefined;
    }
    return { keyId, teamId, bundleId, privateKey };
  } catch {
    return undefined;
  }
}

export function parseGoogleCredential(stored: string): GoogleCredential | undefined {
  try {
    const value: unknown = JSON.parse(stored);
    if (typeof value !== "object" || value === null) return undefined;
    const { clientEmail, privateKey, projectId } = value as Record<string, unknown>;
    if (
      typeof clientEmail !== "string" ||
      typeof privateKey !== "string" ||
      typeof projectId !== "string"
    ) {
      return undefined;
    }
    return { clientEmail, privateKey, projectId };
  } catch {
    return undefined;
  }
}

/**
 * The record a service-account file becomes: only the fields signing needs.
 * The file's own token address is dropped, so the OAuth host stays fixed.
 */
export function googleCredentialFromServiceAccount(text: string): GoogleCredential | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return undefined;
    const record = value as Record<string, unknown>;
    const clientEmail = record["client_email"];
    const privateKey = record["private_key"];
    const projectId = record["project_id"];
    if (
      typeof clientEmail !== "string" ||
      typeof privateKey !== "string" ||
      typeof projectId !== "string" ||
      !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/.test(clientEmail) ||
      !/^[a-z][a-z0-9-]{3,62}$/.test(projectId)
    ) {
      return undefined;
    }
    const key = createPrivateKey({ key: privateKey, format: "pem" });
    if (key.asymmetricKeyType !== "rsa") return undefined;
    return { clientEmail, privateKey, projectId };
  } catch {
    return undefined;
  }
}

/** True when the text is a P-256 PKCS #8 private key, the kind Apple issues. */
export function isAppleSigningKey(pem: string): boolean {
  try {
    const key = createPrivateKey({ key: pem, format: "pem" });
    return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    return false;
  }
}

function appleProviderToken(credential: AppleCredential, now: number): string | undefined {
  return signedJwt(
    "ES256",
    { alg: "ES256", kid: credential.keyId },
    { iss: credential.teamId, iat: Math.floor(now / 1_000) },
    credential.privateKey,
  );
}

function signedJwt(
  algorithm: "ES256" | "RS256",
  header: Record<string, string>,
  claims: Record<string, string | number>,
  privateKey: string,
): string | undefined {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signingInput = `${encode(header)}.${encode(claims)}`;
  try {
    const data = Buffer.from(signingInput, "utf8");
    const signature =
      algorithm === "ES256"
        ? sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" })
        : sign("sha256", data, privateKey);
    return `${signingInput}.${signature.toString("base64url")}`;
  } catch {
    return undefined;
  }
}

interface AppleAnswer {
  readonly status: number;
  readonly reason?: string;
  /** The id Apple gives a new channel, in the `apns-channel-id` response header. */
  readonly channelId?: string;
}

/**
 * One HTTP/2 request to Apple, answered by its status, the reason word it
 * gives and, for a new channel, the channel's id; undefined when it never
 * answered.
 */
function appleRequest(input: {
  readonly origin: string;
  readonly path: string;
  readonly method?: "POST" | "DELETE";
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly timeoutMs: number;
}): Promise<AppleAnswer | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const session = connect(input.origin);
    const finish = (value: AppleAnswer | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(undefined), input.timeoutMs);
    session.on("error", () => finish(undefined));
    const request = session.request({
      [http2Constants.HTTP2_HEADER_METHOD]: input.method ?? "POST",
      [http2Constants.HTTP2_HEADER_PATH]: input.path,
      ...input.headers,
    });
    let status = 0;
    let channelId: string | undefined;
    const chunks: Array<Buffer> = [];
    request.on("response", (headers) => {
      status = Number(headers[http2Constants.HTTP2_HEADER_STATUS] ?? 0);
      const named = headers["apns-channel-id"];
      channelId = typeof named === "string" && named !== "" ? named : undefined;
    });
    request.on("data", (chunk: Buffer) => {
      if (chunks.length < 16) chunks.push(chunk);
    });
    request.on("error", () => finish(undefined));
    request.on("end", () => {
      let reason: string | undefined;
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (typeof parsed === "object" && parsed !== null && "reason" in parsed) {
          reason = typeof parsed.reason === "string" ? parsed.reason : undefined;
        }
      } catch {
        // An empty or unreadable body is a success answer or a refusal without a reason.
      }
      finish(
        status === 0
          ? undefined
          : {
              status,
              ...(reason === undefined ? {} : { reason }),
              ...(channelId === undefined ? {} : { channelId }),
            },
      );
    });
    request.end(input.body);
  });
}

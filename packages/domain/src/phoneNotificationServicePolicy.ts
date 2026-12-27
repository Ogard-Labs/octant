// Rules both sides of the phone notification service follow: the computer
// that sends through an Octant Connect, and the part of that Connect that
// holds the app's push keys (docs/design/octant-connect.md § Phone notifications).

import type { PhoneNotificationRefusalCode, RemotePushFailureReason } from "@octant/contracts";
import { LIVE_STATUS_LIMITS } from "./pushNotificationPolicy";

/**
 * What a card says in place of the computer's name while the phone has thread
 * names off: the service reads a card, so an ordinary one names nothing. The
 * phone puts back the name it knows the computer by.
 */
export const UNNAMED_COMPUTER_LABEL = "Your computer";

/** What an alert's seal is bound to, so a text for one phone and computer opens as no other's. */
export function sealedPushTextInfo(input: {
  readonly hostId: string;
  readonly deviceId: string;
}): string {
  return `octant-push-text-v1\n${input.hostId}\n${input.deviceId}`;
}

/**
 * How long after its start a card can still be on a phone. Apple holds a start
 * until its state goes out of date, and iOS ends a Live Activity itself eight
 * hours after it started. Its channel is deleted then, and not sooner: Apple
 * keeps the card's end on it for a phone that is out of reach.
 */
export const LIVE_STATUS_CARD_REACH_MS = LIVE_STATUS_LIMITS.staleAfterMs + 8 * 60 * 60_000;

/**
 * What the service takes, each well above what a computer that keeps its own
 * limits sends. A phone may hear from several computers, and several computers
 * share one network address. They bound what somebody who learned a phone's
 * token, or who only wants to fill the service, can do.
 */
export const PHONE_NOTIFICATION_SERVICE_LIMITS = {
  /** Requests from one network, of any kind. */
  network: { windowMs: 60_000, limit: 600 },
  /** Cards started from one network. */
  networkCards: { windowMs: 60 * 60_000, limit: 300 },
  /** Alerts to one phone. */
  phoneAlerts: { windowMs: 60_000, limit: 30 },
  /** Live updates to one phone's own card, or its Android status notification. */
  phoneUpdates: { windowMs: 60_000, limit: 30 },
  /** Cards started on one phone. */
  phoneCards: { windowMs: 60 * 60_000, limit: 30 },
  /** Updates of one card this service started. */
  card: { windowMs: 60_000, limit: 30 },
  /** Apple allows an app 10,000 channels in each environment, and every card has one. */
  cards: 9_500,
} as const;

/**
 * What the service tells a computer about Apple's or Google's refusal: only
 * what the person at the computer can act on. A key Apple refuses is the
 * operator's to mend, so it reads as a plain failure there.
 */
export function phoneNotificationRefusalFor(
  reason: RemotePushFailureReason | "apns-broadcast-not-enabled" | "apns-channel-limit",
): PhoneNotificationRefusalCode {
  switch (reason) {
    case "apns-wrong-environment":
    case "apns-wrong-topic":
    case "fcm-sender-mismatch":
      return "wrong-app";
    case "platform-throttled":
      return "platform-throttled";
    case "platform-unreachable":
      return "platform-unreachable";
    default:
      return "failed";
  }
}

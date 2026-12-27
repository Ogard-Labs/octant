// Host-side direct push delivery transport. Sends checked push messages
// straight to Apple (APNs) or Google (FCM) with this host's stored credentials,
// and never falls back to a notification service.

import type {
  LiveActivityChannelSendResult,
  LiveActivityChannelTransport,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import type { DirectPushSender, LiveActivityChannelSendResult as Sent } from "@octant/push-sender";
import type { PushSenderService } from "./pushSenderService";

export interface DirectPushDeliveryTransportOptions {
  readonly pushSender: Pick<
    PushSenderService,
    "enabled" | "hasAnyCredentialSync" | "hasCredentialSync"
  >;
  readonly sender: Pick<DirectPushSender, "sendDetailed" | "liveActivityChannels">;
}

const off = { kind: "failed", retryable: false, category: "provider-unavailable" } as const;

function channelSendResult(sent: Sent): LiveActivityChannelSendResult {
  switch (sent.outcome) {
    case "accepted":
      return { kind: "delivered" };
    case "channel-gone":
      return { kind: "channel-gone" };
    case "destination-gone":
      return { kind: "destination-gone" };
    case "unavailable":
      return off;
    case "failed":
      return { kind: "failed", retryable: true, category: sent.reason };
  }
}

export function createDirectPushDeliveryTransport(
  options: DirectPushDeliveryTransportOptions,
): PushDeliveryTransport & { readonly liveActivityChannels: LiveActivityChannelTransport } {
  const channels = options.sender.liveActivityChannels;
  const liveActivityChannels: LiveActivityChannelTransport = {
    available: () => options.pushSender.enabled() && options.pushSender.hasCredentialSync("ios"),
    stopped: () => !options.pushSender.enabled(),
    follows: (channel) => !("service" in channel),
    async create() {
      if (!options.pushSender.enabled()) return off;
      const made = await channels.create();
      if (made.outcome === "created") return { kind: "created", channel: made.channel };
      if (made.outcome === "unavailable") return off;
      return {
        kind: "failed",
        retryable: made.reason === "platform-unreachable" || made.reason === "platform-throttled",
        category: made.reason,
      };
    },
    // Deleting a channel takes back a send right, so it runs with the switch off too.
    // A card of a notification service has no channel of this host's to delete.
    remove: async (channel) =>
      "service" in channel || (await channels.remove(channel)) === "removed",
    // So does ending the card on it: a card this host started is not left on
    // a phone because the host was told to stop sending.
    async end({ channel, message }) {
      if (message.type !== "live-status" || message.liveStatus.event !== "end") {
        return { kind: "failed", retryable: false, category: "not-an-end" };
      }
      if ("service" in channel) return { kind: "channel-gone" };
      return channelSendResult(await channels.broadcast({ channel, message }));
    },
    async start({ destination, channel, message }) {
      if (!options.pushSender.enabled()) return off;
      if ("service" in channel) return { kind: "channel-gone" };
      return channelSendResult(
        await channels.start({ token: destination.token, channel, message }),
      );
    },
    async broadcast({ channel, message }) {
      if (!options.pushSender.enabled()) return off;
      if ("service" in channel) return { kind: "channel-gone" };
      return channelSendResult(await channels.broadcast({ channel, message }));
    },
  };
  return {
    liveActivityChannels,
    providerDelivery: () =>
      options.pushSender.enabled() && options.pushSender.hasAnyCredentialSync()
        ? "available"
        : "unavailable",
    async send({ destination, message, pendingRequest, current }) {
      if (!options.pushSender.enabled()) return off;
      const result = await options.sender.sendDetailed({
        platform: destination.platform,
        token: destination.token,
        message,
        requestCurrent: () =>
          (!pendingRequest || current?.() !== false) && options.pushSender.enabled(),
      });
      switch (result.outcome) {
        case "accepted":
          return { kind: "delivered" };
        case "destination-gone":
          return { kind: "destination-gone" };
        case "unavailable":
          return off;
        case "failed":
          return { kind: "failed", retryable: true, category: result.reason };
      }
    },
  };
}

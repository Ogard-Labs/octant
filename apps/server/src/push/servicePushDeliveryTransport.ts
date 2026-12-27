// Delivery through a phone notification service (docs/design/octant-connect.md
// § Phone notifications), for a computer that holds no push key of its own.
//
// An alert's words are sealed to the phone before they leave. To a phone whose
// app gave no key for them, the alert goes out as the placeholder alone and
// never in the clear. A card cannot be sealed, so what may be on one is
// decided where it is built.

import { randomBytes } from "node:crypto";
import type {
  LiveActivityChannelRef,
  LiveActivityChannelSendResult,
  LiveActivityChannelTransport,
  PushDeliverySendResult,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import type {
  PhoneNotificationServiceAnswer,
  PhoneNotificationServiceClient,
} from "./phoneNotificationServiceClient";
import type { PushSenderService } from "./pushSenderService";
import { pushTextContent, sealPushText } from "./sealedPushText";

export interface ServicePushDeliveryTransportOptions {
  readonly pushSender: Pick<PushSenderService, "enabled" | "serviceAddress">;
  readonly client: PhoneNotificationServiceClient;
  /** The key the phone registered for its alerts' words, for the token this alert goes to. */
  readonly textKey: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly token: string;
  }) => string | undefined;
}

const off = { kind: "failed", retryable: false, category: "provider-unavailable" } as const;
const unreachable = { kind: "failed", retryable: true, category: "service-unreachable" } as const;
const notOffered = { kind: "failed", retryable: false, category: "service-not-offered" } as const;

function sendResult(answer: PhoneNotificationServiceAnswer): PushDeliverySendResult {
  if (answer.status === "accepted") return { kind: "delivered" };
  if (answer.status === "unreachable") return unreachable;
  switch (answer.code) {
    case "destination-gone":
      return { kind: "destination-gone" };
    case "not-offered":
      return notOffered;
    case "wrong-app":
      return { kind: "failed", retryable: false, category: "service-wrong-app" };
    case "too-many":
      return { kind: "failed", retryable: true, category: "service-busy" };
    case "platform-throttled":
    case "platform-unreachable":
      return { kind: "failed", retryable: true, category: answer.code };
    default:
      return { kind: "failed", retryable: true, category: "service-failed" };
  }
}

function cardResult(answer: PhoneNotificationServiceAnswer): LiveActivityChannelSendResult {
  return answer.status === "refused" &&
    (answer.code === "card-gone" || answer.code === "card-exists")
    ? { kind: "channel-gone" }
    : sendResult(answer);
}

export function createServicePushDeliveryTransport(
  options: ServicePushDeliveryTransportOptions,
): PushDeliveryTransport & { readonly liveActivityChannels: LiveActivityChannelTransport } {
  const { pushSender, client } = options;
  /** Where to send now; undefined while phone notifications are off or no service is chosen. */
  const open = () => (pushSender.enabled() ? pushSender.serviceAddress() : undefined);

  const followsCard = async (
    channel: LiveActivityChannelRef,
    message: Parameters<LiveActivityChannelTransport["broadcast"]>[0]["message"],
  ): Promise<LiveActivityChannelSendResult> => {
    if (!("service" in channel)) return { kind: "channel-gone" };
    if (message.type !== "live-status") return off;
    return cardResult(
      await client.updateCard(channel.service, {
        version: 1,
        card: channel.id,
        liveStatus: message.liveStatus,
      }),
    );
  };

  const liveActivityChannels: LiveActivityChannelTransport = {
    available: () => {
      const address = open();
      // Assumed until the service has said otherwise: nobody is asked just to find out.
      return address !== undefined && client.knownPlatforms(address)?.ios !== false;
    },
    stopped: () => !pushSender.enabled(),
    follows: (channel) => "service" in channel && channel.service === pushSender.serviceAddress(),
    // The card's channel is made with its start. Here only its secret is, once
    // the service has said that it can send to iPhones.
    async create() {
      const address = open();
      if (address === undefined) return off;
      const platforms = await client.platforms(address);
      if (platforms === undefined) return unreachable;
      if (!platforms.ios) return notOffered;
      return {
        kind: "created",
        channel: { id: randomBytes(32).toString("base64url"), service: address },
      };
    },
    // The service deletes the card's channel itself, once the card can be on no phone.
    remove: async () => true,
    async end({ channel, message }) {
      if (message.type !== "live-status" || message.liveStatus.event !== "end") {
        return { kind: "failed", retryable: false, category: "not-an-end" };
      }
      return followsCard(channel, message);
    },
    async start({ destination, channel, message }) {
      const address = open();
      if (address === undefined || message.type !== "live-status") return off;
      // A card of another service, or one this host made itself, cannot start here.
      if (!("service" in channel) || channel.service !== address) return { kind: "channel-gone" };
      return cardResult(
        await client.startCard(address, {
          version: 1,
          card: channel.id,
          token: destination.token,
          liveStatus: message.liveStatus,
        }),
      );
    },
    async broadcast({ channel, message }) {
      const address = open();
      if (address === undefined) return off;
      if (!("service" in channel) || channel.service !== address) return { kind: "channel-gone" };
      return followsCard(channel, message);
    },
  };

  return {
    liveActivityChannels,
    // Said with the switch off too: a card is still taken back then.
    liveStatusPassesService: () => pushSender.serviceAddress() !== undefined,
    providerDelivery: () => (open() === undefined ? "unavailable" : "available"),
    async send({ destination, message, pendingRequest, current }) {
      const address = open();
      if (address === undefined || (pendingRequest && current?.() === false)) return off;
      const { platform, token, deviceId } = destination;
      if (message.type === "live-status") {
        return sendResult(
          await client.liveStatus(address, {
            version: 1,
            platform,
            token,
            liveStatus: message.liveStatus,
          }),
        );
      }
      const { alert } = message;
      const hostId = String(alert.hostId);
      const textKey = options.textKey({ hostId, deviceId, token });
      const sealed =
        textKey === undefined
          ? undefined
          : sealPushText({ hostId, deviceId, textKey, content: pushTextContent(alert) });
      return sendResult(
        await client.alert(address, {
          version: 1,
          platform,
          token,
          collapseId: alert.collapseId,
          urgency: alert.urgency,
          ...(sealed === undefined ? {} : { sealed }),
        }),
      );
    },
  };
}

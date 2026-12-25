// The push delivery transport of a host that may hand its notifications to its
// hub. Where the hub grant ticks Push, each checked push message (with the
// phone's platform and token) goes to the hub over the signed member link so
// the hub sends it directly to Apple (APNs) or Google (FCM) with the hub's own
// credentials. If the hub is unreachable or refuses, the host sends directly
// itself when its own push sender is enabled and holds credentials; otherwise
// the delivery is reported as not sent.

import { genericPushAlert } from "@octant/domain/push-notification-policy";
import { permitsPush, type PushAudience } from "../push/pushAudience";
import type { HubPushDeliveryOutcome, HubPushHandoffV2 } from "@octant/contracts";
import type {
  LiveActivityChannelTransport,
  PushDeliverySendResult,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import type { PushHandoffResult } from "./spokePushService";

/** What the transport needs of this host's spoke role; attached once the hub services exist. */
export interface HubPushHandoffPort {
  readonly granted: () => boolean;
  readonly hand: (
    delivery: HubPushHandoffV2,
    current?: () => boolean,
  ) => Promise<PushHandoffResult | { readonly status: "unconfirmed" }>;
}

/**
 * The transport is made with the automation wiring, before the hub services
 * exist; the remote wiring binds the spoke's port once they do. Until then, or
 * on a host that is no hub's spoke, every delivery goes straight to APNs/FCM
 * through this host's own direct sender.
 */
export interface HubPushHandoffSlot {
  readonly current: () => HubPushHandoffPort | undefined;
  readonly bind: (port: HubPushHandoffPort) => void;
}

export function createHubPushHandoffSlot(): HubPushHandoffSlot {
  let bound: HubPushHandoffPort | undefined;
  return {
    current: () => bound,
    bind: (port) => {
      bound = port;
    },
  };
}

export interface HubPushDeliveryTransportOptions {
  readonly audience: PushAudience;
  readonly showLabels?: (deviceId: string, hostId: string) => boolean;
  /** This host's direct APNs/FCM transport is the only path in pilot mode. */
  readonly direct: PushDeliveryTransport;
  readonly handoff: () => HubPushHandoffPort | undefined;
}

export function createHubPushDeliveryTransport(
  options: HubPushDeliveryTransportOptions,
): PushDeliveryTransport {
  const { audience } = options;
  const withdrawn = {
    kind: "failed",
    retryable: false,
    category: "destination-without-standing",
  } as const;
  const closed = { kind: "failed", retryable: false, category: "provider-unavailable" } as const;
  const directChannels = options.direct.liveActivityChannels;
  // Live status is closed to a pilot, and a channel never goes through a hub:
  // it is a standing send right to one phone's card, made and ended by the
  // computer whose work the card shows. Under a closed audience nothing is
  // made, started or updated, and what an open one left behind is still taken
  // back: a card is ended and its channel deleted.
  const open = () => audience.mode === "on";
  const liveActivityChannels: LiveActivityChannelTransport | undefined =
    directChannels === undefined
      ? undefined
      : {
          available: () => open() && directChannels.available(),
          stopped: () => !open() || directChannels.stopped(),
          create: async () => (open() ? directChannels.create() : closed),
          remove: directChannels.remove,
          end: directChannels.end,
          async start(input) {
            if (!open() || !permitsPush(audience, input.destination.deviceId)) return closed;
            if (input.current?.() === false) return withdrawn;
            return directChannels.start(input);
          },
          async broadcast(input) {
            if (!open()) return closed;
            if (input.current?.() === false) return withdrawn;
            return directChannels.broadcast(input);
          },
        };
  return {
    ...(liveActivityChannels === undefined ? {} : { liveActivityChannels }),
    providerDelivery: () => {
      if (audience.mode === "off" || audience.mode === "invalid") return "unavailable";
      return audience.mode === "on" && options.handoff()?.granted() === true
        ? "available"
        : options.direct.providerDelivery();
    },
    async send(request) {
      const { destination, message } = request;
      const pilot = audience.mode === "pilot";
      if (!permitsPush(audience, destination.deviceId) || (pilot && message.type !== "alert")) {
        return { kind: "failed", retryable: false, category: "provider-unavailable" };
      }
      const redact =
        message.type === "alert" &&
        (pilot || !options.showLabels?.(destination.deviceId, message.alert.hostId));
      const input = redact ? { ...request, message: genericPushAlert(message, pilot) } : request;
      // A delegated handoff carries a token, never a verifiable local device id.
      const port = pilot ? undefined : options.handoff();
      if (input.current?.() === false) return withdrawn;
      if (port === undefined || !port.granted()) return options.direct.send(input);
      const handed = await port.hand(
        {
          version: 2,
          platform: input.destination.platform,
          token: input.destination.token,
          message: input.message,
        },
        input.current,
      );
      if (handed.status === "unconfirmed")
        return { kind: "failed", retryable: false, category: "delivery-unconfirmed" };
      if (handed.status === "forwarded" && handed.answer.outcome === "accepted")
        return { kind: "delivered" };
      if (handed.status === "withdrawn" || input.current?.() === false) return withdrawn;
      if (handed.status === "forwarded") {
        const result = classifyHubOutcome(handed.answer.outcome);
        if (result.kind === "failed" && result.category === "provider-unavailable") {
          if (options.direct.providerDelivery() === "available") {
            return options.direct.send(input);
          }
        }
        return result;
      }
      if (options.direct.providerDelivery() === "available") {
        return options.direct.send(input);
      }
      return notSent(handed);
    },
  };
}

function classifyHubOutcome(outcome: HubPushDeliveryOutcome): PushDeliverySendResult {
  switch (outcome) {
    case "accepted":
      return { kind: "delivered" };
    case "destination-gone":
      return { kind: "destination-gone" };
    case "unavailable":
      return { kind: "failed", retryable: false, category: "provider-unavailable" };
    case "failed":
      return { kind: "failed", retryable: true, category: "platform-failed" };
  }
}

/** The hub could not or would not send, and this host cannot send itself: not sent, as a failure. */
function notSent(
  handed: Exclude<PushHandoffResult, { status: "forwarded" | "withdrawn" }>,
): PushDeliverySendResult {
  if (handed.status === "unreachable") {
    return { kind: "failed", retryable: true, category: "hub-unreachable" };
  }
  if (handed.status === "not-handed") {
    return { kind: "failed", retryable: false, category: "provider-unavailable" };
  }
  const retryable = handed.kind === "rate-limited" || handed.kind === "handing-back";
  return { kind: "failed", retryable, category: "hub-refused" };
}

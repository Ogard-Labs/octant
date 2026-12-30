// The push delivery transport of a computer that may hand its notifications to
// another. Where the person chose a linked computer as the sender, each checked
// push message (with the phone's platform and token) goes to it over the signed
// link, and it sends directly to Apple (APNs) or Google (FCM) with its own
// credentials. If it is unreachable or refuses, this computer sends itself
// when its own push sender is on and has a way to; otherwise the delivery is
// reported as not sent.

import { genericPushAlert } from "@octant/domain/push-notification-policy";
import { permitsPush, type PushAudience } from "../push/pushAudience";
import type { HubPushAnswer, HubPushDeliveryOutcome, HubPushHandoffV2 } from "@octant/contracts";
import type {
  LiveActivityChannelTransport,
  PushDeliverySendResult,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";

export type PushHandoffResult =
  | { readonly status: "forwarded"; readonly answer: HubPushAnswer }
  /** The sender may already have sent. Never retry or fall back. */
  | { readonly status: "unconfirmed" }
  /** This computer hands its notifications to no other right now; it sends them itself. */
  | { readonly status: "not-handed" }
  | { readonly status: "unreachable" }
  /** The sender answered and refused; `kind` is its own word. */
  | { readonly status: "declined"; readonly kind: string };

/** What the transport needs to hand one on; attached once the linked computers are known. */
export interface HubPushHandoffPort {
  readonly granted: () => boolean;
  readonly hand: (
    delivery: HubPushHandoffV2,
    current?: () => boolean,
  ) => Promise<PushHandoffResult>;
}

/**
 * The transport is made with the automation wiring, before the links to other
 * computers exist; the remote wiring binds the port once they do. Until then, or
 * where no other computer was chosen, every delivery goes straight to APNs/FCM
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
  /** This host's own way, with its keys or through a notification service, is the only path in pilot mode. */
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
  const unconfirmed = {
    kind: "failed",
    retryable: false,
    category: "delivery-unconfirmed",
  } as const;
  const directChannels = options.direct.liveActivityChannels;
  // Live status is closed to a pilot, and a channel never goes through another computer:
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
          follows: directChannels.follows,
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
    liveStatusPassesService: () => options.direct.liveStatusPassesService?.() === true,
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
      const passesService = () => options.direct.liveStatusPassesService?.() === true;
      const builtForService = passesService();
      const handed = await port.hand(
        {
          version: 2,
          platform: input.destination.platform,
          token: input.destination.token,
          message: input.message,
        },
        input.current,
      );
      if (handed.status === "unconfirmed") return unconfirmed;
      if (handed.status === "forwarded" && handed.answer.outcome !== "unavailable") {
        return classifyOutcome(handed.answer.outcome);
      }
      // A late answer stops fallback. It cannot prove a missing reply was a cancellation.
      if (input.current?.() === false) {
        return handed.status === "unreachable" ? unconfirmed : withdrawn;
      }
      // A live status names this computer only where no service reads it. One
      // built before the person chose a service is not sent there: the next is.
      if (message.type === "live-status" && passesService() !== builtForService) {
        return { kind: "failed", retryable: true, category: "provider-unavailable" };
      }
      if (options.direct.providerDelivery() === "available") {
        return options.direct.send(input);
      }
      return handed.status === "forwarded" ? closed : notSent(handed);
    },
  };
}

function classifyOutcome(
  outcome: Exclude<HubPushDeliveryOutcome, "unavailable">,
): PushDeliverySendResult {
  switch (outcome) {
    case "accepted":
      return { kind: "delivered" };
    case "destination-gone":
      return { kind: "destination-gone" };
    case "failed":
      return { kind: "failed", retryable: true, category: "platform-failed" };
  }
}

/** The sender could not or would not send, and this host cannot send itself: not sent, as a failure. */
function notSent(
  handed: Exclude<PushHandoffResult, { status: "forwarded" | "unconfirmed" }>,
): PushDeliverySendResult {
  if (handed.status === "unreachable") {
    return { kind: "failed", retryable: true, category: "hub-unreachable" };
  }
  if (handed.status === "not-handed") {
    return { kind: "failed", retryable: false, category: "provider-unavailable" };
  }
  const retryable = handed.kind === "rate-limited";
  return { kind: "failed", retryable, category: "hub-refused" };
}

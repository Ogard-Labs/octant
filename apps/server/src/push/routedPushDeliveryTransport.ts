// One transport over the two ways this computer can send: with its own push
// keys, or through a phone notification service. The person chooses; a
// failure on one way never falls over to the other.

import type {
  LiveActivityChannelRef,
  LiveActivityChannelTransport,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import type { PushSenderService } from "./pushSenderService";

type Way = PushDeliveryTransport & {
  readonly liveActivityChannels: LiveActivityChannelTransport;
};

export interface RoutedPushDeliveryTransportOptions {
  readonly pushSender: Pick<PushSenderService, "route">;
  readonly ownKey: Way;
  readonly service: Way;
}

export function createRoutedPushDeliveryTransport(
  options: RoutedPushDeliveryTransportOptions,
): PushDeliveryTransport {
  const chosen = () =>
    options.pushSender.route() === "service" ? options.service : options.ownKey;
  const channels = () => chosen().liveActivityChannels;
  // A card is ended the way it was started, whichever way is chosen now.
  const madeBy = (channel: LiveActivityChannelRef) =>
    ("service" in channel ? options.service : options.ownKey).liveActivityChannels;
  return {
    liveActivityChannels: {
      available: () => channels().available(),
      stopped: () => channels().stopped(),
      follows: (channel) => channels().follows(channel),
      create: () => channels().create(),
      remove: (channel) => madeBy(channel).remove(channel),
      end: (input) => madeBy(input.channel).end(input),
      start: (input) => channels().start(input),
      broadcast: (input) => channels().broadcast(input),
    },
    liveStatusPassesService: () => chosen().liveStatusPassesService?.() === true,
    providerDelivery: () => chosen().providerDelivery(),
    send: (input) => chosen().send(input),
  };
}

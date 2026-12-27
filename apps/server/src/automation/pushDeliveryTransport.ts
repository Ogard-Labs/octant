import type {
  AutomationNotificationProviderDelivery,
  HubDirectPushEnvironment,
  RemotePushPlatform,
} from "@octant/contracts";
import type { CheckedPushMessageV2 } from "@octant/domain/push-notification-policy";

export type PushDeliverySendResult =
  | { readonly kind: "delivered" }
  /** The platform refused the destination as gone; the host clears it. */
  | { readonly kind: "destination-gone" }
  | {
      readonly kind: "failed";
      readonly retryable: boolean;
      readonly category: string;
    };

export interface PushDeliveryDestination {
  readonly deviceId: string;
  readonly platform: RemotePushPlatform;
  readonly token: string;
}

/**
 * Host-side push transport, shared by ordinary threads and Automation runs.
 * Accepts only `CheckedPushMessageV2`, branded by the domain push builder after
 * every free-text field has passed the host-side secret check. Sends directly
 * to Apple (APNs) or Google (FCM), through a phone notification service, or
 * hands off to the host's hub when Push is granted.
 */
export interface PushDeliveryTransport {
  readonly providerDelivery: () => AutomationNotificationProviderDelivery;
  readonly send: (input: {
    readonly destination: PushDeliveryDestination;
    readonly message: CheckedPushMessageV2;
    /** Locally tracked approval or question. The wire kind alone can also mean a parked run. */
    readonly pendingRequest?: true;
    /** Recheck local consent after waiting for a peer, before handing over data or falling back. */
    readonly current?: () => boolean;
  }) => Promise<PushDeliverySendResult>;
  /**
   * Starting and following a Live Activity by push. Absent on a transport that
   * cannot, which the host reads as "the phone starts its own".
   */
  readonly liveActivityChannels?: LiveActivityChannelTransport;
  /**
   * Whether live status passes a notification service now. It can read a card,
   * so an ordinary one then leaves the computer's name out as well.
   */
  readonly liveStatusPassesService?: () => boolean;
}

/**
 * What one phone's Live Activity follows, as the host keeps it: the Apple
 * broadcast channel this host made, or the card it started through a
 * notification service. The service made that card's channel and never answers
 * it; `id` is the host's own secret for the card there.
 */
export type LiveActivityChannelRef =
  | {
      readonly id: string;
      readonly environment: HubDirectPushEnvironment;
      readonly bundleId: string;
    }
  | { readonly id: string; readonly service: string };

/** Tells channels apart: an id means something only where it was made. */
export function liveActivityChannelKey(channel: LiveActivityChannelRef): string {
  return "service" in channel
    ? `${channel.service}\0${channel.id}`
    : `${channel.environment}\0${channel.bundleId}\0${channel.id}`;
}

export type LiveActivityChannelSendResult =
  | PushDeliverySendResult
  /** The channel is gone at Apple or no longer fits how this host sends; the host makes another. */
  | { readonly kind: "channel-gone" };

/**
 * Live Activity channels are this host's own, whether it made one with its key
 * or started the card through a notification service. They are never handed to
 * another computer: a channel is a standing send right to one phone's card,
 * and the computer that made it is the one that ends it.
 *
 * `end` and `remove` take that right back. They need no leave to send, so
 * they run with phone notifications off, for any audience and after the host
 * changed how it sends, wherever it still has what the channel was made with.
 */
export interface LiveActivityChannelTransport {
  /** Whether this host has a way to send to Apple and may use it now. */
  readonly available: () => boolean;
  /**
   * Whether this host is told not to send to phones: phone notifications are
   * off, or the audience is closed. That is a decision, where a key that is
   * not at hand is not, so a card the host started is taken back on it.
   */
  readonly stopped: () => boolean;
  /**
   * Whether this host still sends the way the channel was made: with its own
   * key, or through that one service. A card it can update no more after the
   * person chose another way is taken back.
   */
  readonly follows: (channel: LiveActivityChannelRef) => boolean;
  readonly create: () => Promise<
    | { readonly kind: "created"; readonly channel: LiveActivityChannelRef }
    | { readonly kind: "failed"; readonly retryable: boolean; readonly category: string }
  >;
  /** True once the host has nothing left to delete; false when that could not be confirmed. */
  readonly remove: (channel: LiveActivityChannelRef) => Promise<boolean>;
  /** Ends the card that follows the channel. Takes an `end` and nothing else. */
  readonly end: (input: {
    readonly channel: LiveActivityChannelRef;
    readonly message: CheckedPushMessageV2;
  }) => Promise<LiveActivityChannelSendResult>;
  readonly start: (input: {
    readonly destination: PushDeliveryDestination;
    readonly channel: LiveActivityChannelRef;
    readonly message: CheckedPushMessageV2;
    readonly current?: () => boolean;
  }) => Promise<LiveActivityChannelSendResult>;
  readonly broadcast: (input: {
    readonly channel: LiveActivityChannelRef;
    readonly message: CheckedPushMessageV2;
    readonly current?: () => boolean;
  }) => Promise<LiveActivityChannelSendResult>;
}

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
 * to Apple (APNs) or Google (FCM), or hands off to the host's hub when Push is
 * granted.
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
}

/** The Apple broadcast channel a host made for one phone's Live Activity. */
export interface LiveActivityChannelRef {
  readonly id: string;
  readonly environment: HubDirectPushEnvironment;
  readonly bundleId: string;
}

export type LiveActivityChannelSendResult =
  | PushDeliverySendResult
  /** The channel is gone at Apple or no longer fits this host's key; the host makes another. */
  | { readonly kind: "channel-gone" };

/**
 * Live Activity channels are this host's own traffic with Apple. They are
 * never handed to another computer: a channel is a standing send right to one
 * phone's card, and the computer that made it is the one that ends it.
 *
 * `end` and `remove` take that right back. They need no leave to send, so
 * they run with phone notifications off and for any audience, wherever this
 * host still holds the Apple key the channel was made with.
 */
export interface LiveActivityChannelTransport {
  /** Whether this host holds an Apple key and may send with it now. */
  readonly available: () => boolean;
  /**
   * Whether this host is told not to send to phones: phone notifications are
   * off, or the audience is closed. That is a decision, where a key that is
   * not at hand is not, so a card the host started is taken back on it.
   */
  readonly stopped: () => boolean;
  readonly create: () => Promise<
    | { readonly kind: "created"; readonly channel: LiveActivityChannelRef }
    | { readonly kind: "failed"; readonly retryable: boolean; readonly category: string }
  >;
  /** True once the channel no longer exists at Apple; false when that could not be confirmed. */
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

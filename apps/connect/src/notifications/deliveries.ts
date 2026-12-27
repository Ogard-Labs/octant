import type { PushMessageV2, RemotePushPlatform } from "@octant/contracts";
import type {
  PhoneNotificationAlertRequestV1,
  PhoneNotificationCardRequestV1,
  PhoneNotificationCardUpdateRequestV1,
  PhoneNotificationLiveStatusRequestV1,
  PhoneNotificationRefusalCode,
} from "@octant/contracts/phone-notification-service";
import {
  LIVE_STATUS_CARD_REACH_MS,
  phoneNotificationRefusalFor,
  PHONE_NOTIFICATION_SERVICE_LIMITS as LIMITS,
} from "@octant/domain/phone-notification-service-policy";
import {
  recheckHubPushMessage,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";
import type {
  DirectPushSendResult,
  DirectPushSender,
  LiveActivityChannelFailureReason,
} from "@octant/push-sender";
import { sha256Base64Url } from "../keys.ts";
import { networkKey, WindowCounter, type Clock } from "../limits.ts";
import type { Cards } from "./cards.ts";

export type Outcome =
  | { readonly status: "accepted" }
  | {
      readonly status: "refused";
      readonly code: PhoneNotificationRefusalCode;
      readonly retryAfterMs?: number;
    };

export interface DeliveriesOptions {
  readonly sender: Pick<DirectPushSender, "sendDetailed" | "sendSealed" | "liveActivityChannels">;
  readonly platforms: Readonly<Record<RemotePushPlatform, boolean>>;
  readonly cards: Cards;
  readonly clock: Clock;
  /** Writes one line for whoever runs the service. */
  readonly say: (line: string) => void;
}

const ACCEPTED: Outcome = { status: "accepted" };
const NETWORKS = 10_000;
const PHONES = 50_000;
const HOUR_MS = 60 * 60_000;
/** After Apple did not delete one channel, how long the rest are left alone. */
const DELETE_RETRY_MS = 10 * 60_000;
const DELETES_PER_SWEEP = 50;

/** What only the operator can mend, in the words of the log. */
const OPERATOR_LINES: Partial<Record<LiveActivityChannelFailureReason, string>> = {
  "apns-key-refused": "Apple refused the push key. Check its key ID and team ID.",
  "apns-key-unreadable": "The Apple push key cannot be used to sign.",
  "apns-broadcast-not-enabled":
    "Apple does not let this app start cards by push. Turn on Broadcast under Push Notifications for the app's ID.",
  "apns-channel-limit": "Apple gives this app no more channels for cards.",
  "fcm-token-refused": "Google refused the push account.",
  "fcm-auth-refused": "Google does not let the push account send messages.",
};

const refused = (code: PhoneNotificationRefusalCode, retryAfterMs?: number): Outcome => ({
  status: "refused",
  code,
  ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
});

/**
 * The words were checked on the computer that sent them, which alone knows its
 * secrets. Here they are bounded and cleaned once more before Apple or Google
 * sees them.
 */
const checked = (message: PushMessageV2): CheckedPushMessageV2 =>
  recheckHubPushMessage(message, { status: "ready", values: [] });

/**
 * The rules of phone notifications: whom it sends for, how often, and what it
 * keeps (docs/design/octant-connect.md § Phone notifications).
 *
 * It asks nobody to sign in. Whoever holds a phone's token, which the phone
 * gave its own computers, may send it an alert that says nothing readable, and
 * start a card. So every phone, card and network has its limit, and the only
 * thing written down is which Apple channels have to be deleted.
 */
export class Deliveries {
  readonly #options: DeliveriesOptions;
  readonly #network: WindowCounter;
  readonly #networkCards: WindowCounter;
  readonly #phoneAlerts: WindowCounter;
  readonly #phoneUpdates: WindowCounter;
  readonly #phoneCards: WindowCounter;
  readonly #cardUpdates: WindowCounter;
  /** The cards being started now. */
  readonly #starting = new Map<string, Promise<Outcome>>();
  readonly #said = new Map<string, number>();

  constructor(options: DeliveriesOptions) {
    this.#options = options;
    const { clock } = options;
    const counter = (
      limit: { readonly windowMs: number; readonly limit: number },
      capacity: number,
    ) => new WindowCounter({ clock, ...limit, capacity });
    this.#network = counter(LIMITS.network, NETWORKS);
    this.#networkCards = counter(LIMITS.networkCards, NETWORKS);
    this.#phoneAlerts = counter(LIMITS.phoneAlerts, PHONES);
    this.#phoneUpdates = counter(LIMITS.phoneUpdates, PHONES);
    this.#phoneCards = counter(LIMITS.phoneCards, PHONES);
    this.#cardUpdates = counter(LIMITS.card, LIMITS.cards);
  }

  /** Counts one request of any kind from this network; the milliseconds to wait, or 0. */
  admit(client: string): number {
    return this.#network.take(networkKey(client));
  }

  async alert(request: PhoneNotificationAlertRequestV1): Promise<Outcome> {
    if (!this.#options.platforms[request.platform]) return refused("not-offered");
    const wait = this.#phoneAlerts.take(phoneKey(request));
    if (wait > 0) return refused("too-many", wait);
    return this.#sent(await this.#options.sender.sendSealed(request));
  }

  async liveStatus(request: PhoneNotificationLiveStatusRequestV1): Promise<Outcome> {
    if (!this.#options.platforms[request.platform]) return refused("not-offered");
    const wait = this.#phoneUpdates.take(phoneKey(request));
    if (wait > 0) return refused("too-many", wait);
    const { liveStatus, platform, token } = request;
    const message = checked({ type: "live-status", liveStatus });
    return this.#sent(await this.#options.sender.sendDetailed({ platform, token, message }));
  }

  /**
   * Starts a card, and makes the Apple channel it follows only for that. A
   * channel is kept when Apple took the start, or may have; otherwise it is
   * given back at once, so asking for cards on phones that do not exist uses
   * up none of the channels Apple allows the app.
   */
  async startCard(request: PhoneNotificationCardRequestV1, client: string): Promise<Outcome> {
    const { card, token } = request;
    const { cards, platforms } = this.#options;
    if (!platforms.ios) return refused("not-offered");
    const wait = Math.max(
      this.#networkCards.take(networkKey(client)),
      this.#phoneCards.take(phoneKey({ platform: "ios", token })),
    );
    if (wait > 0) return refused("too-many", wait);
    if (this.#starting.has(card) || cards.find(card) !== undefined) return refused("card-exists");
    if (cards.count() + this.#starting.size >= LIMITS.cards) {
      this.#tell("cards-full", "No room for more cards. New ones are refused until some end.");
      return refused("too-many", HOUR_MS);
    }
    const start = this.#start(request);
    this.#starting.set(card, start);
    try {
      return await start;
    } finally {
      this.#starting.delete(card);
    }
  }

  async #start({ card, token, liveStatus }: PhoneNotificationCardRequestV1): Promise<Outcome> {
    const { cards, clock, sender } = this.#options;
    const made = await sender.liveActivityChannels.create();
    if (made.outcome === "unavailable") return refused("not-offered");
    if (made.outcome === "failed") {
      // Nothing was sent to the phone, so no answer here is no card there.
      return made.reason === "platform-unreachable" ? refused("failed") : this.#failed(made.reason);
    }
    cards.add(card, made.channel, clock() + LIVE_STATUS_CARD_REACH_MS);
    const sent = await sender.liveActivityChannels.start({
      token,
      channel: made.channel,
      message: checked({ type: "live-status", liveStatus }),
    });
    if (sent.outcome === "accepted") return ACCEPTED;
    if (sent.outcome === "failed" && sent.reason === "platform-unreachable") {
      return this.#failed(sent.reason);
    }
    cards.letGo(card);
    // Apple may be slow to delete, and the computer waits for what became of the card.
    void this.sweep().catch(() => undefined);
    if (sent.outcome === "failed") return this.#failed(sent.reason);
    return refused(sent.outcome === "destination-gone" ? "destination-gone" : "failed");
  }

  async updateCard({ card, liveStatus }: PhoneNotificationCardUpdateRequestV1): Promise<Outcome> {
    const { cards, sender } = this.#options;
    // The computer may have lost the answer to a start that is still under way.
    // Its end then waits for the card, which would otherwise stay up.
    await this.#starting.get(card)?.catch(() => undefined);
    const channel = cards.find(card);
    if (channel === undefined) return refused("card-gone");
    // An end takes the card back, so it is never the one update too many.
    const wait = liveStatus.event === "end" ? 0 : this.#cardUpdates.take(sha256Base64Url(card));
    if (wait > 0) return refused("too-many", wait);
    const sent = await sender.liveActivityChannels.broadcast({
      channel,
      message: checked({ type: "live-status", liveStatus }),
    });
    switch (sent.outcome) {
      case "accepted":
        return ACCEPTED;
      case "failed":
        return this.#failed(sent.reason);
      case "unavailable":
        return refused("not-offered");
      default:
        cards.letGo(card);
        return refused("card-gone");
    }
  }

  /** Deletes the channels whose cards can be on no phone any more. */
  async sweep(): Promise<void> {
    const { cards, clock, sender } = this.#options;
    for (const { key, channel } of cards.due(clock(), DELETES_PER_SWEEP)) {
      if ((await sender.liveActivityChannels.remove(channel)) === "removed") {
        cards.forget(key);
        continue;
      }
      cards.postpone(key, clock() + DELETE_RETRY_MS);
      return;
    }
  }

  #sent(result: DirectPushSendResult): Outcome {
    switch (result.outcome) {
      case "accepted":
        return ACCEPTED;
      case "destination-gone":
        return refused("destination-gone");
      case "unavailable":
        return refused("not-offered");
      case "failed":
        return this.#failed(result.reason);
    }
  }

  #failed(reason: LiveActivityChannelFailureReason): Outcome {
    const line = OPERATOR_LINES[reason];
    if (line !== undefined) this.#tell(reason, line);
    return refused(phoneNotificationRefusalFor(reason));
  }

  /** Once an hour for each thing, and with nothing of the request it came from. */
  #tell(what: string, line: string): void {
    const now = this.#options.clock();
    if (now - (this.#said.get(what) ?? -HOUR_MS) < HOUR_MS) return;
    this.#said.set(what, now);
    this.#options.say(`octant-connect notifications: ${line}`);
  }
}

/** Apple's tokens are hexadecimal in either case, and one phone has one limit however it is spelt. */
function phoneKey(phone: {
  readonly platform: RemotePushPlatform;
  readonly token: string;
}): string {
  const token = phone.platform === "ios" ? phone.token.toLowerCase() : phone.token;
  return sha256Base64Url(`${phone.platform}\n${token}`);
}

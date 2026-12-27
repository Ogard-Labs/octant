// Requests from this computer to a phone notification service, the part of an
// Octant Connect that holds the app's push keys
// (docs/design/octant-connect.md § Phone notifications).
//
// A request names neither this computer nor an account. Every answer is
// untrusted text until it reads as one of the contract's shapes, a redirect is
// refused, and nothing is asked before a phone or a person here needs it.

import {
  decodePhoneNotificationAnswerV1,
  decodePhoneNotificationServiceAboutV1,
  PHONE_NOTIFICATION_SERVICE_PATHS as PATHS,
  type PhoneNotificationAlertRequestV1,
  type PhoneNotificationCardRequestV1,
  type PhoneNotificationCardUpdateRequestV1,
  type PhoneNotificationLiveStatusRequestV1,
  type PhoneNotificationRefusalCode,
  type PhoneNotificationServiceAboutV1,
} from "@octant/contracts/phone-notification-service";
import { boundedBytes } from "../connect/connectClient";

/** The service itself waits ten seconds for Apple, and twice that to start a card. */
const SEND_TIMEOUT_MS = 25_000;
const ABOUT_TIMEOUT_MS = 8_000;
/** What a service can send to changes only when its operator adds a key. */
const ABOUT_FRESH_MS = 10 * 60_000;
const ANSWER_MAX_BYTES = 4_096;

export type PhoneNotificationServiceAnswer =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly code: PhoneNotificationRefusalCode }
  /** No answer that reads as the service's own, so it may have been delivered all the same. */
  | { readonly status: "unreachable" };

export type PhoneNotificationPlatforms = PhoneNotificationServiceAboutV1["platforms"];

export interface PhoneNotificationServiceClientOptions {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly now: () => number;
}

export class PhoneNotificationServiceClient {
  readonly #options: PhoneNotificationServiceClientOptions;
  #known:
    | {
        readonly address: string;
        readonly platforms: PhoneNotificationPlatforms;
        readonly readAtMs: number;
      }
    | undefined;

  constructor(options: PhoneNotificationServiceClientOptions) {
    this.#options = options;
  }

  /**
   * Which phones the service at this address can send to, asked again when the
   * last answer is older than ten minutes; undefined when none answers there.
   */
  async platforms(address: string): Promise<PhoneNotificationPlatforms | undefined> {
    const known = this.#known;
    if (
      known?.address === address &&
      Math.abs(this.#options.now() - known.readAtMs) < ABOUT_FRESH_MS
    ) {
      return known.platforms;
    }
    let platforms: PhoneNotificationPlatforms;
    try {
      const answer = await this.#ask(address, PATHS.about, undefined, ABOUT_TIMEOUT_MS);
      ({ platforms } = decodePhoneNotificationServiceAboutV1(answer));
    } catch {
      return undefined;
    }
    this.#known = { address, platforms, readAtMs: this.#options.now() };
    return platforms;
  }

  /** What the service last said it can send to, without asking it. */
  knownPlatforms(address: string): PhoneNotificationPlatforms | undefined {
    return this.#known?.address === address ? this.#known.platforms : undefined;
  }

  alert(address: string, request: PhoneNotificationAlertRequestV1) {
    return this.#send(address, PATHS.alerts, request);
  }

  liveStatus(address: string, request: PhoneNotificationLiveStatusRequestV1) {
    return this.#send(address, PATHS.liveStatus, request);
  }

  startCard(address: string, request: PhoneNotificationCardRequestV1) {
    return this.#send(address, PATHS.cards, request);
  }

  updateCard(address: string, request: PhoneNotificationCardUpdateRequestV1) {
    return this.#send(address, PATHS.cardUpdates, request);
  }

  async #send(
    address: string,
    path: string,
    request: unknown,
  ): Promise<PhoneNotificationServiceAnswer> {
    try {
      return decodePhoneNotificationAnswerV1(
        await this.#ask(address, path, JSON.stringify(request), SEND_TIMEOUT_MS),
      );
    } catch {
      return { status: "unreachable" };
    }
  }

  async #ask(
    address: string,
    path: string,
    body: string | undefined,
    timeoutMs: number,
  ): Promise<unknown> {
    const response = await this.#options.fetch(`${address}${path}`, {
      method: body === undefined ? "GET" : "POST",
      // A phone's token goes to the address the person chose and nowhere else.
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body }),
    });
    return JSON.parse((await boundedBytes(response, ANSWER_MAX_BYTES)).toString("utf8"));
  }
}

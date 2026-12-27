// A phone notification service as a computer meets it: it reads each request
// by the contract the real one reads it by, keeps the cards started on it, and
// answers in the contract's words. The real one is tested in apps/connect.

import {
  decodePhoneNotificationAlertRequestV1,
  decodePhoneNotificationCardRequestV1,
  decodePhoneNotificationCardUpdateRequestV1,
  decodePhoneNotificationLiveStatusRequestV1,
  PHONE_NOTIFICATION_SERVICE_PATHS as PATHS,
  type PhoneNotificationAlertRequestV1,
  type PhoneNotificationCardRequestV1,
  type PhoneNotificationCardUpdateRequestV1,
  type PhoneNotificationLiveStatusRequestV1,
  type PhoneNotificationRefusalCode,
} from "@octant/contracts/phone-notification-service";

export type ServiceRequest =
  | { readonly kind: "about" }
  | { readonly kind: "alert"; readonly body: PhoneNotificationAlertRequestV1 }
  | { readonly kind: "live-status"; readonly body: PhoneNotificationLiveStatusRequestV1 }
  | { readonly kind: "card"; readonly body: PhoneNotificationCardRequestV1 }
  | { readonly kind: "card-update"; readonly body: PhoneNotificationCardUpdateRequestV1 };

const accepted = () => Response.json({ status: "accepted" }, { status: 202 });
const refused = (code: PhoneNotificationRefusalCode) =>
  Response.json({ status: "refused", code }, { status: 503 });

export function notificationServiceStandIn(address: string) {
  const requests: ServiceRequest[] = [];
  /** Every request as it was sent, for what must not be anywhere in one. */
  const sent: string[] = [];
  const cards = new Set<string>();
  const world = {
    platforms: { ios: true, android: true },
    /** Answers the next sends with this instead. */
    refuse: undefined as PhoneNotificationRefusalCode | undefined,
    /** Nobody answers at the address. */
    down: false,
    /** Something answers there that is no notification service. */
    stranger: false,
  };
  const answer = (path: string, body: unknown): Response => {
    if (path === PATHS.about) {
      requests.push({ kind: "about" });
      return Response.json({ version: 1, platforms: world.platforms });
    }
    if (path === PATHS.alerts) {
      requests.push({ kind: "alert", body: decodePhoneNotificationAlertRequestV1(body) });
    } else if (path === PATHS.liveStatus) {
      requests.push({
        kind: "live-status",
        body: decodePhoneNotificationLiveStatusRequestV1(body),
      });
    } else if (path === PATHS.cards) {
      const request = decodePhoneNotificationCardRequestV1(body);
      requests.push({ kind: "card", body: request });
      if (world.refuse === undefined) cards.add(request.card);
    } else if (path === PATHS.cardUpdates) {
      const request = decodePhoneNotificationCardUpdateRequestV1(body);
      requests.push({ kind: "card-update", body: request });
      if (!cards.has(request.card)) return refused("card-gone");
    } else {
      return new Response("Not found", { status: 404 });
    }
    return world.refuse === undefined ? accepted() : refused(world.refuse);
  };
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const { origin, pathname } = new URL(url);
    if (origin !== address || world.down) throw new TypeError("fetch failed");
    if (init.redirect !== "error") throw new Error("a request would follow a redirect");
    if (world.stranger) return new Response("<!doctype html><title>Hello</title>");
    const body = typeof init.body === "string" ? init.body : undefined;
    sent.push(JSON.stringify({ url, headers: init.headers, body }));
    return answer(pathname, body === undefined ? undefined : JSON.parse(body));
  };
  return { address, fetch, requests, sent, cards, world };
}

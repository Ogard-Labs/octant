import {
  decodePhoneNotificationAlertRequestV1,
  decodePhoneNotificationCardRequestV1,
  decodePhoneNotificationCardUpdateRequestV1,
  decodePhoneNotificationLiveStatusRequestV1,
  PHONE_NOTIFICATION_REQUEST_MAX_BYTES,
  PHONE_NOTIFICATION_SERVICE_PATHS as PATHS,
  type PhoneNotificationAnswerV1,
  type PhoneNotificationRefusalCode,
  type PhoneNotificationServiceAboutV1,
} from "@octant/contracts/phone-notification-service";
import { createDirectPushSender, type DirectPushSenderOptions } from "@octant/push-sender";
import { answer } from "../answers.ts";
import { clientAddress, type Clock } from "../limits.ts";
import { Cards } from "./cards.ts";
import type { NotificationsConfig } from "./config.ts";
import { Deliveries, type Outcome } from "./deliveries.ts";

const SWEEP_MS = 60_000;

const STATUS: Readonly<Record<PhoneNotificationRefusalCode, number>> = {
  malformed: 400,
  "too-many": 429,
  "destination-gone": 410,
  "card-gone": 410,
  "card-exists": 409,
  "not-offered": 503,
  "wrong-app": 422,
  "platform-throttled": 503,
  "platform-unreachable": 504,
  failed: 502,
};

export interface NotificationsDependencies {
  readonly clock?: Clock;
  readonly say?: (line: string) => void;
  /** Tests point these at stand-ins for Apple and Google; no setting or request can. */
  readonly origins?: DirectPushSenderOptions["origins"];
  readonly sendTimeoutMs?: number;
}

export interface NotificationsService {
  readonly listening: string;
  /** Deletes what is due now, as the timer does. */
  sweep(): Promise<void>;
  stop(): void;
}

function respond(outcome: Outcome): Response {
  if (outcome.status === "accepted") {
    return answer({ status: "accepted" } satisfies PhoneNotificationAnswerV1, 202);
  }
  const { code, retryAfterMs } = outcome;
  const response = answer(
    { status: "refused", code } satisfies PhoneNotificationAnswerV1,
    STATUS[code],
  );
  if (retryAfterMs !== undefined) {
    response.headers.set("retry-after", String(Math.max(1, Math.ceil(retryAfterMs / 1_000))));
  }
  return response;
}

const refuse = (code: PhoneNotificationRefusalCode, retryAfterMs?: number) =>
  respond({ status: "refused", code, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) });

type Act = (client: string) => Promise<Outcome>;

/** What this path does with this body; undefined for a path there is none of. Throws on a body that is not its own. */
function readRequest(
  deliveries: Deliveries,
  path: string,
  body: () => Promise<unknown>,
): Promise<Act> | undefined {
  switch (path) {
    case PATHS.alerts:
      return body().then((sent) => {
        const request = decodePhoneNotificationAlertRequestV1(sent);
        return () => deliveries.alert(request);
      });
    case PATHS.liveStatus:
      return body().then((sent) => {
        const request = decodePhoneNotificationLiveStatusRequestV1(sent);
        return () => deliveries.liveStatus(request);
      });
    case PATHS.cards:
      return body().then((sent) => {
        const request = decodePhoneNotificationCardRequestV1(sent);
        return (client) => deliveries.startCard(request, client);
      });
    case PATHS.cardUpdates:
      return body().then((sent) => {
        const request = decodePhoneNotificationCardUpdateRequestV1(sent);
        return () => deliveries.updateCard(request);
      });
    default:
      return undefined;
  }
}

/**
 * Starts phone notifications, a process of its own beside Connect: a fault in
 * sign-in or the relay reaches no push key, and one here reaches no account.
 * Nothing is logged per request.
 */
export function startNotificationsService(
  config: NotificationsConfig,
  dependencies: NotificationsDependencies = {},
): NotificationsService {
  const clock = dependencies.clock ?? Date.now;
  const cards = new Cards(config.dataDir);
  const platforms = { ios: config.apple !== undefined, android: config.google !== undefined };
  const sender = createDirectPushSender({
    credentials: { apple: async () => config.apple, google: async () => config.google },
    environment: () => config.environment,
    now: clock,
    ...(dependencies.origins === undefined ? {} : { origins: dependencies.origins }),
    ...(dependencies.sendTimeoutMs === undefined ? {} : { timeoutMs: dependencies.sendTimeoutMs }),
  });
  const deliveries = new Deliveries({
    sender,
    platforms,
    cards,
    clock,
    say: dependencies.say ?? console.log,
  });
  const about: PhoneNotificationServiceAboutV1 = { version: 1, platforms };

  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: PHONE_NOTIFICATION_REQUEST_MAX_BYTES,
    // A card takes two answers from Apple, which has ten seconds for each.
    idleTimeout: 30,
    fetch: async (request, listener) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/healthz") return answer({ status: "ok" });
      const client = clientAddress(
        request,
        listener.requestIP(request)?.address,
        config.trustProxy,
      );
      const wait = deliveries.admit(client);
      if (wait > 0) return refuse("too-many", wait);
      if (request.method === "GET" && pathname === PATHS.about) return answer(about);
      const read =
        request.method === "POST"
          ? readRequest(deliveries, pathname, () => request.json())
          : undefined;
      if (read === undefined) return answer({ status: "refused" }, 404);
      let act: Act;
      try {
        act = await read;
      } catch {
        return refuse("malformed");
      }
      try {
        return respond(await act(client));
      } catch {
        // A failure names nothing about the request it came from.
        return refuse("failed");
      }
    },
    error: () => refuse("failed"),
  });

  const timer = setInterval(() => void deliveries.sweep().catch(() => undefined), SWEEP_MS);
  return {
    listening: `http://127.0.0.1:${String(server.port)}`,
    sweep: () => deliveries.sweep(),
    stop: () => {
      clearInterval(timer);
      void server.stop(true);
      cards.close();
    },
  };
}

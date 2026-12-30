import { randomUUID } from "node:crypto";
import {
  decodeDirectPushRequest,
  decodeHubPushAnswer,
  decodeHubPushHandoffV2,
  decodeRemotePushStatusV1,
  HUB_PUSH_BODY_MAX_BYTES,
  type DirectPushRequest,
  type HubPushHandoffV2,
  type RemotePushStatusV1,
} from "@octant/contracts";
import { decidePushRate } from "@octant/domain";
import {
  recheckHubPushMessage,
  type HeldSecretSnapshot,
} from "@octant/domain/push-notification-policy";
import type { DirectPushSender } from "@octant/push-sender";
import type { PushSenderService } from "../push/pushSenderService";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { DirectComputerLinks } from "./directComputerLinks";
import { readDirectMessage, sendDirectMessage, type DirectServiceLink } from "./directServiceLink";
import type { HubPushHandoffPort } from "./hubPushTransport";
import { HUB_LINK_REQUEST_TIMEOUT_MS } from "./hubLink";

const path = "/api/computers/push";
/** What the phone's own platform may take to answer. */
const PLATFORM_TIMEOUT_MS = 10_000;
/** The offer waits while the sender claims it back, sends it to the phone's platform, and answers. */
const HANDOFF_TIMEOUT_MS = HUB_LINK_REQUEST_TIMEOUT_MS + PLATFORM_TIMEOUT_MS + 8_000;
type Peer = NonNullable<ReturnType<DirectComputerLinks["pushPeer"]>>;
const response = (data: unknown) =>
  Response.json(data, { headers: { "cache-control": "no-store" } });
const denied = () => new Response(null, { status: 403 });
const hostOf = (delivery: HubPushHandoffV2) =>
  String(
    delivery.message.type === "alert"
      ? delivery.message.alert.hostId
      : delivery.message.liveStatus.hostId,
  );

export function createDirectPush(
  options: DirectServiceLink & {
    readonly links: Pick<DirectComputerLinks, "pushPeer" | "pushSender">;
    readonly local: Pick<
      PushSenderService,
      "pushStatusForPhone" | "statusForOtherComputer" | "allowsForwarding"
    >;
    /** Only the plain send: a Live Activity channel is never another computer's to use. */
    readonly sender: Pick<DirectPushSender, "send">;
    readonly readHeldSecrets: () => Promise<HeldSecretSnapshot>;
  },
) {
  const { links, local } = options;
  const recent = new Map<string, readonly number[]>();
  // Only a signed callback from the selected sender can consume a live offer.
  // A lost response after that point is ambiguous, so it must not trigger fallback.
  const pending = new Map<
    string,
    {
      readonly peer: Peer;
      readonly current: () => boolean;
      readonly delivery: HubPushHandoffV2;
      readonly until: number;
    }
  >();
  const selected = () => {
    const id = links.pushSender();
    return id ? links.pushPeer(id) : undefined;
  };
  const handoff: HubPushHandoffPort = {
    granted: () => !!links.pushSender(),
    async hand(delivery, current = () => true) {
      const peer = selected();
      if (!peer) return { status: "not-handed" };
      if (
        hostOf(delivery) !== String(options.identity().hostId) ||
        Buffer.byteLength(JSON.stringify(delivery)) > HUB_PUSH_BODY_MAX_BYTES
      )
        return { status: "declined", kind: "malformed" };
      const id = randomUUID();
      pending.set(id, { peer, current, delivery, until: options.now() + HANDOFF_TIMEOUT_MS });
      try {
        const result = await sendDirectMessage(
          options,
          peer,
          path,
          { kind: "offer", id, platform: delivery.platform },
          1024,
          HANDOFF_TIMEOUT_MS,
        );
        if (!pending.has(id) && result?.ok) {
          const answer = decodeHubPushAnswer(await result.json());
          // Platform timeouts and rejections share this outcome. A timeout
          // cannot prove the phone did not already receive the notification.
          if (answer.outcome === "failed") return { status: "unconfirmed" };
          if (answer.outcome === "accepted") peer.used();
          return { status: "forwarded", answer };
        }
        if (!pending.has(id)) return { status: "unconfirmed" };
        return result
          ? { status: "declined", kind: result.status === 429 ? "rate-limited" : "sender-off" }
          : { status: "unreachable" };
      } catch {
        return pending.has(id) ? { status: "unreachable" } : { status: "unconfirmed" };
      } finally {
        pending.delete(id);
      }
    },
  };
  async function status(): Promise<RemotePushStatusV1> {
    const peer = selected();
    if (!peer) return local.pushStatusForPhone();
    let remote: RemotePushStatusV1 | undefined;
    try {
      const answer = await sendDirectMessage(options, peer, path, { kind: "status" }, 1024);
      if (answer?.ok) remote = decodeRemotePushStatusV1(await answer.json());
    } catch {
      return local.pushStatusForPhone();
    }
    const own = await local.pushStatusForPhone();
    if (!peer.current() || remote?.status !== "available" || !remote.platforms) return own;
    if (own.status !== "available") return remote;
    return {
      status: "available",
      platforms: {
        ios: !!own.platforms?.ios || remote.platforms.ios,
        android: !!own.platforms?.android || remote.platforms.android,
      },
      // This host's own way is what it falls back to, so the phone is told of it.
      ...(own.service === undefined ? {} : { service: own.service }),
    };
  }
  async function route(request: Request, facts?: RemoteRouteFacts) {
    const signed = await readDirectMessage(request, facts, path, 1024, links.pushPeer);
    if (!signed || signed instanceof Response) return signed;
    const { peer, body } = signed;
    let command: DirectPushRequest;
    try {
      command = decodeDirectPushRequest(JSON.parse(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (!peer.current()) return denied();
    if (command.kind === "claim") {
      const item = pending.get(command.id);
      if (
        !peer.use ||
        !item ||
        item.peer.peer.id !== peer.peer.id ||
        !item.peer.current() ||
        !item.current() ||
        item.until <= options.now()
      )
        return denied();
      pending.delete(command.id);
      return response(item.delivery);
    }
    if (!peer.offer) return denied();
    const now = options.now();
    for (const [id, times] of recent)
      if (!times.some((time) => time > now - 60_000)) recent.delete(id);
    const limit = decidePushRate({
      recent: recent.get(peer.peer.id) ?? [],
      nowMs: now,
      windowMs: 60_000,
      max: 60,
    });
    if (limit.status === "refuse") return new Response(null, { status: 429 });
    recent.set(peer.peer.id, limit.recent);
    const available = await local.statusForOtherComputer();
    if (!peer.current()) return denied();
    if (command.kind === "status") return response(available);
    if (
      available.status !== "available" ||
      !available.platforms?.[command.platform] ||
      !local.allowsForwarding()
    )
      return denied();
    const claim = await sendDirectMessage(
      options,
      peer,
      path,
      { kind: "claim", id: command.id },
      HUB_PUSH_BODY_MAX_BYTES,
    );
    if (!claim?.ok) return denied();
    let delivery: HubPushHandoffV2;
    try {
      delivery = decodeHubPushHandoffV2(await claim.json());
    } catch {
      return denied();
    }
    if (hostOf(delivery) !== peer.peer.id || delivery.platform !== command.platform)
      return denied();
    let held: HeldSecretSnapshot;
    try {
      held = await options.readHeldSecrets();
    } catch {
      held = { status: "unavailable" };
    }
    const requestCurrent = () => peer.current() && local.allowsForwarding();
    if (!requestCurrent()) return denied();
    // A sender always uses its own platform connection. Its chosen sender, if
    // any, has no role in this other computer's notification.
    const outcome = await options.sender.send({
      platform: delivery.platform,
      token: delivery.token,
      message: recheckHubPushMessage(delivery.message, held),
      requestCurrent,
    });
    if (outcome === "accepted") peer.used();
    return response({ status: "forwarded", outcome });
  }
  return { route, status, handoff };
}

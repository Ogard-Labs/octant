// A member's public entrance hands each admitted request and `/relay/v1`
// WebSocket upgrade to the acting hub over the pinned private transport
// (decision H30), so a front with connectors on several machines keeps one
// address and only the acting hub serves. Each transfer travels on a
// member-to-member route signed with this host's identity key; the acting hub
// runs it through its own entrance or relay service as if it had arrived there.

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  PUBLIC_ENTRANCE_MAX_RELAY_TUNNELS,
  PUBLIC_FORWARD_MAX_WIRE_BYTES,
  decodePublicForwardAnswer,
  decodePublicForwardEnvelope,
  type PublicForwardAnswer,
  type PublicForwardEnvelope,
} from "@octant/contracts";
import {
  WebSocketEndpoint,
  isWebSocketKey,
  newWebSocketKey,
  webSocketAcceptFor,
  type WebSocketLivenessOptions,
  type WebSocketTransportStream,
} from "../webSocketRelay";
import { listenerPinFromDigest } from "./hubCrypto";
import {
  HUB_LINK_HEADER,
  HUB_PEER_KEY_HEADER,
  sendHubLinkRequest,
  signHubLinkRequest,
} from "./hubLink";
import { RELAY_MAX_MESSAGE_BYTES } from "./hubRelayService";
import type { HubHostIdentity } from "./hubService";
import type { HubStatePort } from "./hubStateStore";
import { openPinnedSocket, type HubNetwork, type HubTransport } from "./pinnedHubTransport";
import { publicCopyTargets } from "./publicStandIn";

export const PUBLIC_FORWARD_ROUTE = "/api/hub/public/forward";
export const PUBLIC_FORWARD_RELAY_ROUTE = "/api/hub/public/forward-relay";

const RELAY_FORWARD_HANDSHAKE_TIMEOUT_MS = 10_000;
const RELAY_FORWARD_MAX_HANDSHAKE_BYTES = 8 * 1024;

function actingHubTarget(
  state: HubStatePort,
  followingStandby: string | undefined,
): { readonly memberId: string; readonly origin: string; readonly pin: string } | undefined {
  const link = state.load().link;
  if (link === undefined || link.removed === true) return undefined;
  if (followingStandby === undefined) {
    return {
      memberId: String(link.hubMemberId),
      origin: link.hubOrigin,
      pin: link.hubListenerPin,
    };
  }
  const standby = publicCopyTargets(link, true).find(
    (target) => target.memberId === followingStandby,
  );
  return standby === undefined
    ? undefined
    : { memberId: standby.memberId, origin: standby.origin, pin: standby.pin };
}

/** Sends one request to the hub this member follows; undefined when it cannot be reached or answers wrongly. */
export async function forwardToActingHub(input: {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly envelope: PublicForwardEnvelope;
  readonly now: number;
  /** The standby this member follows while the hub is down; absent, the hub. */
  readonly followingStandby?: string | undefined;
}): Promise<PublicForwardAnswer | undefined> {
  const link = input.state.load().link;
  const target = actingHubTarget(input.state, input.followingStandby);
  if (link === undefined || target === undefined) return undefined;
  const identity = input.identity();
  const answer = await sendHubLinkRequest({
    transport: input.transport,
    target: { origin: target.origin, pin: listenerPinFromDigest(target.pin) },
    signHostPayload: identity.signing.signHostPayload,
    senderMemberId: String(link.selfMemberId),
    recipientMemberId: target.memberId,
    method: "POST",
    path: PUBLIC_FORWARD_ROUTE,
    body: JSON.stringify(input.envelope),
    headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
    now: input.now,
    maxResponseBytes: PUBLIC_FORWARD_MAX_WIRE_BYTES,
  });
  if (answer.status === "unreachable" || !answer.response.ok) return undefined;
  try {
    return decodePublicForwardAnswer(await answer.response.json());
  } catch {
    return undefined;
  }
}

/** Reads a forwarded request on the acting hub; undefined for a body that is not one. */
export function readForwardedRequest(body: string): PublicForwardEnvelope | undefined {
  try {
    return decodePublicForwardEnvelope(JSON.parse(body));
  } catch {
    return undefined;
  }
}

function refuseUpgrade(socket: Duplex, status: string): void {
  if (!socket.destroyed && !socket.writableEnded) {
    socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
  }
}

function asTransportStream(socket: Duplex): WebSocketTransportStream | undefined {
  const candidate = socket as Duplex & Partial<WebSocketTransportStream>;
  if (typeof candidate.setTimeout !== "function" || typeof candidate.setNoDelay !== "function") {
    return undefined;
  }
  return candidate as WebSocketTransportStream;
}

export interface ForwardedRelayHandle {
  readonly handle: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
  /** Closes every forwarded relay tunnel held by this member at once. */
  readonly closeAll: () => void;
}

/**
 * Forwards `/relay/v1` WebSocket upgrades from a non-acting member's public
 * entrance to the acting hub (primary hub or followed standby) over a signed,
 * pinned member-to-member WebSocket upgrade. Frames stay opaque to this
 * member, and close codes propagate end-to-end.
 */
export function createForwardRelayToActingHub(input: {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly now: () => number;
  readonly followingStandby?: () => string | undefined;
  readonly network?: HubNetwork;
  readonly maxTunnels?: number;
  readonly liveness?: WebSocketLivenessOptions;
}): ForwardedRelayHandle {
  const maxTunnels = input.maxTunnels ?? PUBLIC_ENTRANCE_MAX_RELAY_TUNNELS;
  const active = new Set<() => void>();
  let inFlight = 0;

  const handle = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on("error", () => undefined);
    const key = request.headers["sec-websocket-key"];
    const deviceTransport = asTransportStream(socket);
    if (
      deviceTransport === undefined ||
      request.headers.upgrade?.toLowerCase() !== "websocket" ||
      !isWebSocketKey(key) ||
      request.headers["sec-websocket-version"] !== "13"
    ) {
      refuseUpgrade(socket, "400 Bad Request");
      return;
    }
    if (inFlight >= maxTunnels) {
      refuseUpgrade(socket, "503 Service Unavailable");
      return;
    }
    const link = input.state.load().link;
    const target = actingHubTarget(input.state, input.followingStandby?.());
    if (link === undefined || target === undefined) {
      refuseUpgrade(socket, "503 Service Unavailable");
      return;
    }
    inFlight += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      inFlight -= 1;
    };
    socket.pause();
    let deviceGone = false;
    const onEarlyClose = () => {
      deviceGone = true;
    };
    socket.once("close", onEarlyClose);

    void (async () => {
      let upstream;
      try {
        upstream = await openPinnedSocket(
          { origin: target.origin, pin: listenerPinFromDigest(target.pin) },
          input.network,
        );
      } catch {
        release();
        refuseUpgrade(socket, "503 Service Unavailable");
        return;
      }
      if (deviceGone || socket.destroyed) {
        upstream.destroy();
        release();
        return;
      }
      const identity = input.identity();
      const upstreamKey = newWebSocketKey();
      const header = signHubLinkRequest({
        signHostPayload: identity.signing.signHostPayload,
        senderMemberId: String(link.selfMemberId),
        recipientMemberId: target.memberId,
        method: "GET",
        path: PUBLIC_FORWARD_RELAY_ROUTE,
        body: "",
        now: input.now(),
      });
      upstream.write(
        [
          `GET ${PUBLIC_FORWARD_RELAY_ROUTE} HTTP/1.1`,
          `Host: ${new URL(target.origin).host}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${upstreamKey}`,
          "Sec-WebSocket-Version: 13",
          `${HUB_LINK_HEADER}: ${header}`,
          `${HUB_PEER_KEY_HEADER}: ${identity.signing.hostPublicKey}`,
          "",
          "",
        ].join("\r\n"),
      );
      const answer = await new Promise<
        { readonly head: string; readonly rest: Buffer } | undefined
      >((resolve) => {
        let received = Buffer.alloc(0);
        const finish = (value: { readonly head: string; readonly rest: Buffer } | undefined) => {
          clearTimeout(timer);
          upstream.off("data", onData);
          upstream.off("close", onClose);
          resolve(value);
        };
        const onData = (chunk: Buffer) => {
          received = Buffer.concat([received, chunk]);
          const split = received.indexOf("\r\n\r\n");
          if (split >= 0) {
            finish({
              head: received.subarray(0, split).toString("latin1"),
              rest: received.subarray(split + 4),
            });
          } else if (received.byteLength > RELAY_FORWARD_MAX_HANDSHAKE_BYTES) {
            finish(undefined);
          }
        };
        const onClose = () => finish(undefined);
        const timer = setTimeout(() => finish(undefined), RELAY_FORWARD_HANDSHAKE_TIMEOUT_MS);
        timer.unref?.();
        upstream.on("data", onData);
        upstream.once("close", onClose);
      });
      socket.off("close", onEarlyClose);
      const lines = answer?.head.split("\r\n") ?? [];
      const statusLine = lines[0] ?? "";
      const accepted =
        statusLine.startsWith("HTTP/1.1 101 ") &&
        lines.some(
          (line) =>
            line.toLowerCase() ===
            `sec-websocket-accept: ${webSocketAcceptFor(upstreamKey)}`.toLowerCase(),
        );
      if (answer === undefined || !accepted || deviceGone || socket.destroyed) {
        upstream.destroy();
        release();
        refuseUpgrade(
          socket,
          statusLine.startsWith("HTTP/1.1 404 ") ? "404 Not Found" : "503 Service Unavailable",
        );
        return;
      }
      upstream.pause();
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${webSocketAcceptFor(key)}`,
          "",
          "",
        ].join("\r\n"),
      );
      const deviceEnd = new WebSocketEndpoint(deviceTransport, "server", RELAY_MAX_MESSAGE_BYTES);
      const hubEnd = new WebSocketEndpoint(upstream, "client", RELAY_MAX_MESSAGE_BYTES);
      let closed = false;
      const closeBoth = (code = 1001, reason = "relay closed") => {
        if (closed) return;
        closed = true;
        active.delete(closeBoth);
        release();
        deviceEnd.close(code, reason);
        hubEnd.close(code, reason);
      };
      active.add(closeBoth);
      deviceEnd.start(
        {
          message: (message) => hubEnd.send(message),
          closed: (code, reason) => closeBoth(code, reason),
        },
        head,
      );
      hubEnd.start(
        {
          message: (message) => deviceEnd.send(message),
          closed: (code, reason) => closeBoth(code, reason),
        },
        answer.rest,
      );
      deviceEnd.enableLiveness(input.liveness);
      hubEnd.enableLiveness(input.liveness);
    })().catch(() => {
      release();
      refuseUpgrade(socket, "503 Service Unavailable");
    });
  };

  return {
    handle,
    closeAll: () => {
      for (const close of Array.from(active)) close();
    },
  };
}

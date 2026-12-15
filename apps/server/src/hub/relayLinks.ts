// The member-to-member requests behind the device relay, each signed with this
// host's identity key over the pinned private transport: a host handing the hub
// (and named standbys when Standby is ticked) the device keys it lets through,
// and the acting hub opening one device's tunnel on that host as a WebSocket
// whose upgrade the host checks like any hub request.

import {
  decodeHubRelayDevicesReceipt,
  type HubRelayDevicesUpdate,
  type RelayAddress,
} from "@octant/contracts";
import { WebSocketEndpoint, newWebSocketKey, webSocketAcceptFor } from "../webSocketRelay";
import { listenerPinFromDigest } from "./hubCrypto";
import {
  HUB_LINK_HEADER,
  HUB_PEER_KEY_HEADER,
  sendHubLinkRequest,
  signHubLinkRequest,
} from "./hubLink";
import { HUB_LINK_ROUTES, HUB_RELAY_TUNNEL_PREFIX } from "./hubLinkRoutes";
import type { HubHostIdentity } from "./hubService";
import type { HubStatePort } from "./hubStateStore";
import { memberOrigin } from "./memberOrigin";
import { openPinnedSocket, type HubNetwork, type HubTransport } from "./pinnedHubTransport";
import {
  copyEpoch,
  isSelf,
  publicCopyTargets,
  servingRosterMembers,
  localPublicHost,
  type OwnPublicServices,
} from "./publicStandIn";
import { grantConfirmTimeoutMs } from "./pushService";
import { RELAY_MAX_MESSAGE_BYTES, type RelayTunnelEnd } from "./hubRelayService";
import type { SpokeRelayHubPort } from "./spokeRelayService";

const HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_HANDSHAKE_BYTES = 8 * 1024;

interface LinkDependencies {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly now: () => number;
  /** This host's own services, for copies and local tunnels that name it. */
  readonly own?: () => OwnPublicServices;
}

/**
 * What a host reaches its hub through for the relay, and each named standby
 * when its person ticked Standby. Device key fingerprints are non-secret
 * identifiers, so every copy recipient gets the same list; only the hub names
 * a relay address.
 */
export function spokeRelayHubPort(
  deps: LinkDependencies & { readonly standbyGranted?: () => boolean },
): SpokeRelayHubPort {
  const standbyGranted = () => deps.standbyGranted?.() === true;
  return {
    recipients: () =>
      `${publicCopyTargets(deps.state.load().link, standbyGranted())
        .map((target) => target.memberId)
        .join(",")}@${copyEpoch(deps.state.load().link)}`,
    sendDevices: async (update: HubRelayDevicesUpdate) => {
      const state = deps.state.load();
      const local = localPublicHost(state, deps.identity);
      if (local) {
        const receipt = deps.own?.().relay?.receiveDevices(local, update);
        return receipt
          ? { taken: true, ...(receipt.relay ? { relay: receipt.relay } : {}) }
          : { taken: false };
      }
      if (state.publicEntrance?.localHostId) return { taken: false };
      const link = state.link;
      if (link === undefined || link.removed === true) return { taken: false };
      const targets = publicCopyTargets(link, standbyGranted());
      if (targets.length === 0) return { taken: false };
      const identity = deps.identity();
      const current = new Set(targets.map((target) => target.memberId));
      const withdrawn = publicCopyTargets(link, true).filter(
        (target) => !current.has(target.memberId),
      );
      const sends: ReadonlyArray<{
        readonly target: (typeof targets)[number];
        readonly body: HubRelayDevicesUpdate;
      }> = [
        ...targets.map((target) => ({ target, body: update })),
        ...withdrawn.map((target) => ({ target, body: { fingerprints: [] } })),
      ];
      let complete = true;
      let hubTaken = false;
      let relay: RelayAddress | undefined;
      for (const { target, body } of sends) {
        const isPrimaryHub = target.memberId === String(link.hubMemberId);
        const own = deps.own?.();
        if (own?.relay !== undefined && isSelf(deps.state.load(), target.memberId)) {
          own.relay.receiveDevices(target.memberId, body);
          if (isPrimaryHub) hubTaken = true;
          continue;
        }
        const answer = await sendHubLinkRequest({
          transport: deps.transport,
          target: { origin: target.origin, pin: listenerPinFromDigest(target.pin) },
          signHostPayload: identity.signing.signHostPayload,
          senderMemberId: String(link.selfMemberId),
          recipientMemberId: target.memberId,
          method: "POST",
          path: HUB_LINK_ROUTES.publicRelayDevices,
          body: JSON.stringify(body),
          headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
          now: deps.now(),
        });
        if (answer.status !== "answered" || !answer.response.ok) {
          complete = false;
          continue;
        }
        // Only the hub this host follows names a relay address, and only over
        // the connection held to its pin.
        if (!isPrimaryHub) continue;
        hubTaken = true;
        try {
          const receipt = decodeHubRelayDevicesReceipt(await answer.response.json());
          relay = receipt.relay;
        } catch {
          relay = undefined;
        }
      }
      if (!complete) {
        if (!hubTaken) return { taken: false };
        return relay === undefined
          ? { taken: false, hubTaken: true }
          : { taken: false, hubTaken: true, relay };
      }
      return relay === undefined ? { taken: true } : { taken: true, relay };
    },
  };
}

/**
 * Opens one device's tunnel on a roster member: a pinned TLS connection to its
 * listener, a signed WebSocket upgrade naming the device key's fingerprint, and
 * the socket handed over once the member accepted. When a standing-in standby
 * relays to itself, the tunnel stays in-process under the same grant and list
 * checks. Undefined for anything else.
 */
export async function openRelayTunnel(
  deps: LinkDependencies & {
    readonly selfMemberId: () => string;
    readonly network?: HubNetwork;
  },
  targetMemberId: string,
  deviceFingerprint: string,
): Promise<RelayTunnelEnd | undefined> {
  const state = deps.state.load();
  const own = deps.own?.();
  if (own?.spokeRelay !== undefined && isSelf(state, targetMemberId)) {
    const opened = own.spokeRelay.openLocalTunnel({ deviceFingerprint });
    return opened.status === "accepted" ? opened.tunnel : undefined;
  }
  const member = servingRosterMembers(state).find(
    (entry) => String(entry.memberId) === targetMemberId,
  );
  if (member === undefined || member.role === "guest") return undefined;
  const origin =
    state.hub?.enabled === true
      ? (state.hub.members.find((record) => String(record.memberId) === targetMemberId)
          ?.listenerOrigin ?? memberOrigin(member))
      : memberOrigin(member);
  if (origin === undefined) return undefined;
  let socket;
  try {
    socket = await openPinnedSocket(
      { origin, pin: listenerPinFromDigest(member.listenerPin) },
      deps.network,
    );
  } catch {
    return undefined;
  }
  const identity = deps.identity();
  const path = `${HUB_RELAY_TUNNEL_PREFIX}${deviceFingerprint}`;
  const key = newWebSocketKey();
  const header = signHubLinkRequest({
    signHostPayload: identity.signing.signHostPayload,
    senderMemberId: deps.selfMemberId(),
    recipientMemberId: targetMemberId,
    method: "GET",
    path,
    body: "",
    now: deps.now(),
  });
  socket.write(
    [
      `GET ${path} HTTP/1.1`,
      `Host: ${new URL(origin).host}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
      `${HUB_LINK_HEADER}: ${header}`,
      `${HUB_PEER_KEY_HEADER}: ${identity.signing.hostPublicKey}`,
      "",
      "",
    ].join("\r\n"),
  );
  // A spoke asked by a standing-in standby probes its hub first, which may
  // take a whole link deadline when the hub hangs; wait long enough for that.
  const timeoutMs =
    state.hub?.enabled === true
      ? HANDSHAKE_TIMEOUT_MS
      : Math.max(HANDSHAKE_TIMEOUT_MS, grantConfirmTimeoutMs());
  const answer = await new Promise<{ readonly head: string; readonly rest: Buffer } | undefined>(
    (resolve) => {
      let received = Buffer.alloc(0);
      const finish = (value: { readonly head: string; readonly rest: Buffer } | undefined) => {
        clearTimeout(timer);
        socket.off("data", onData);
        socket.off("close", onClose);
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
        } else if (received.byteLength > MAX_HANDSHAKE_BYTES) {
          finish(undefined);
        }
      };
      const onClose = () => finish(undefined);
      const timer = setTimeout(() => finish(undefined), timeoutMs);
      socket.on("data", onData);
      socket.once("close", onClose);
    },
  );
  const lines = answer?.head.split("\r\n") ?? [];
  const accepted =
    (lines[0] ?? "").startsWith("HTTP/1.1 101 ") &&
    lines.some(
      (line) =>
        line.toLowerCase() === `sec-websocket-accept: ${webSocketAcceptFor(key)}`.toLowerCase(),
    );
  if (answer === undefined || !accepted) {
    socket.destroy();
    return undefined;
  }
  socket.pause();
  return {
    endpoint: new WebSocketEndpoint(socket, "client", RELAY_MAX_MESSAGE_BYTES),
    head: answer.rest,
  };
}

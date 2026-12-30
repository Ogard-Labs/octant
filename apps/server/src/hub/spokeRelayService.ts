// The device relay's owning half. The person names which paired devices may come
// through this computer's public entrance; the half that faces the internet is
// told only those devices' key fingerprints, and only while the relay is on. When
// it opens a tunnel, this half checks again that the device is listed, still
// active, and that remote access is not paused, then serves the tunnel's bytes
// as this computer's own listener: the device's TLS ends here.

import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";
import type {
  AuditActingPrincipal,
  HubMembershipChangedPayload,
  HubRelayDevicesUpdate,
  RelayAddress,
  RemoteRelayAddressAnswer,
} from "@octant/contracts";
import type { RequestTransportFacts } from "../server";
import type { WebSocketMessage, WebSocketPeer, WebSocketPeerEvents } from "../webSocketRelay";
import { drainRelayedConnection, webSocketByteStream } from "../relayedConnection";
import type { RelayTunnelEnd } from "./hubRelayService";
import type { HubStatePort, SpokeRelayState } from "./hubStateStore";
import { localPublicHost } from "./ownPublicServices";

export interface RelayDevice {
  readonly deviceId: string;
  readonly fingerprint: string;
  readonly active: boolean;
}

/** Whether the list was taken, and the relay's address when it is known. */
export type SpokeRelayHubAnswer =
  | { readonly taken: false }
  | { readonly taken: true; readonly relay?: RelayAddress };

export interface SpokeRelayHubPort {
  /** Hands over the list of device keys the person lets through. */
  readonly sendDevices: (update: HubRelayDevicesUpdate) => Promise<SpokeRelayHubAnswer>;
}

export interface SpokeRelayServiceOptions {
  readonly state: HubStatePort;
  /** Whether the person turned the device relay on. */
  readonly relayGranted: () => boolean;
  readonly hub: SpokeRelayHubPort;
  /** This host's paired devices, as its device registry holds them now. */
  readonly devices: () => ReadonlyArray<RelayDevice>;
  readonly paused: () => boolean;
  /** Serves one relayed byte stream as this host's listener; false while it is not ready. */
  readonly serve: (socket: Duplex, facts: RequestTransportFacts) => boolean;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now?: () => number;
}

export type RelayAllowOutcome =
  | { readonly status: "changed"; readonly allowed: boolean }
  | { readonly status: "refused"; readonly kind: "unknown-device" };

export type RelayTunnelRefusal =
  | "relay-not-granted"
  | "remote-access-paused"
  | "device-not-listed"
  | "busy";

// The entrance caps tunnels too; this half does not rely on it, since each
// tunnel here is its own TLS server.
const TUNNELS_MAX = 32;

/**
 * How often a look sends the list again although nothing here changed, so a
 * relay address the person changed (a Funnel port, their own front) reaches
 * this computer's devices without waiting for a device change.
 */
export const RELAY_ADDRESS_REFRESH_MS = 10 * 60 * 1000;

const EMPTY: SpokeRelayState = { deviceIds: [] };

export class SpokeRelayService {
  readonly #options: SpokeRelayServiceOptions;
  /** What was last taken, so a look sends again only when it changed. */
  #lastSent: string | undefined;
  #lastSentAt = 0;
  /** Each open relayed stream, by the device key it carries. */
  readonly #streams = new Map<string, Set<Duplex>>();

  constructor(options: SpokeRelayServiceOptions) {
    this.#options = options;
  }

  view(): ReadonlyArray<{ readonly deviceId: string; readonly allowed: boolean }> {
    const allowed = new Set(this.#load().deviceIds);
    return this.#options
      .devices()
      .filter((device) => device.active)
      .map((device) => ({ deviceId: device.deviceId, allowed: allowed.has(device.deviceId) }));
  }

  async allow(
    deviceId: string,
    allowed: boolean,
    principal: AuditActingPrincipal,
  ): Promise<RelayAllowOutcome> {
    const known = this.#options
      .devices()
      .some((device) => device.deviceId === deviceId && device.active);
    if (allowed && !known) return { status: "refused", kind: "unknown-device" };
    const held = this.#load();
    const others = held.deviceIds.filter((id) => id !== deviceId);
    this.#save({ ...held, deviceIds: allowed ? [...others, deviceId] : others });
    this.#options.record({ change: "relay-device-changed", actingPrincipal: principal });
    this.sweep();
    await this.publish();
    return { status: "changed", allowed };
  }

  /** A device lost its standing here: it leaves the list at once. */
  async deviceRemoved(deviceId: string): Promise<void> {
    const held = this.#load();
    if (held.deviceIds.includes(deviceId)) {
      this.#save({ ...held, deviceIds: held.deviceIds.filter((id) => id !== deviceId) });
    }
    this.sweep();
    await this.publish();
  }

  /**
   * Ends each open relayed stream whose device may no longer come through:
   * the relay turned off, the device forgotten or unlisted, or remote access paused.
   * Passing `"after-response"` (used for key self-rotation) allows an in-flight
   * HTTP response carrying the rotation receipt to flush before closing the
   * stream while still blocking further requests and closing WebSockets at once.
   */
  sweep(mode: "immediate" | "after-response" = "immediate"): void {
    const allowed = this.#options.paused() ? new Set<string>() : new Set(this.#fingerprints());
    for (const [fingerprint, streams] of this.#streams) {
      if (allowed.has(fingerprint)) continue;
      for (const stream of streams) {
        if (mode === "after-response" && drainRelayedConnection(stream)) continue;
        stream.destroy();
      }
      this.#streams.delete(fingerprint);
    }
  }

  /** The fingerprints that may be admitted: listed, active, and only while the relay is on. */
  #fingerprints(): ReadonlyArray<string> {
    if (!this.#options.relayGranted()) return [];
    const allowed = new Set(this.#load().deviceIds);
    return this.#options
      .devices()
      .filter((device) => device.active && allowed.has(device.deviceId))
      .map((device) => device.fingerprint)
      .sort();
  }

  /** What was last sent, and whose entrance took it, so turning it on again sends the list again. */
  #sendKey(fingerprints: ReadonlyArray<string>): string {
    return `${this.#relayOwner() ?? ""}#${fingerprints.join(",")}`;
  }

  #relayOwner() {
    return localPublicHost(this.#options.state.load());
  }

  async publish(): Promise<void> {
    const fingerprints = this.#fingerprints();
    const key = this.#sendKey(fingerprints);
    const sent = await this.#options.hub.sendDevices({ fingerprints });
    const held = this.#load();
    if (sent.taken) {
      this.#lastSent = key;
      this.#lastSentAt = this.#now();
      // Only an address naming this computer is kept; none (the switch off, or
      // no public address) clears it.
      const hub = this.#relayOwner();
      const address =
        sent.relay !== undefined &&
        hub !== undefined &&
        String(sent.relay.hubMemberId) === String(hub)
          ? sent.relay
          : undefined;
      this.#save({
        deviceIds: held.deviceIds,
        ...(address === undefined ? {} : { address }),
      });
    } else if (held.unpublished !== true) {
      this.#save({ ...held, unpublished: true });
    }
  }

  /**
   * What this computer tells one of its own paired devices about reaching it
   * from the internet: the relay's address, only while the relay is on, the
   * device is listed and active, and the address names this computer. The route that answers it is refused through the relay.
   */
  relayAddressFor(deviceId: string): RemoteRelayAddressAnswer {
    const unavailable = { status: "unavailable" } as const;
    if (!this.#options.relayGranted()) return unavailable;
    const held = this.#load();
    if (!held.deviceIds.includes(deviceId)) return unavailable;
    if (!this.#options.devices().some((device) => device.deviceId === deviceId && device.active))
      return unavailable;
    const owner = this.#relayOwner();
    const address = held.address;
    if (owner === undefined || address === undefined) return unavailable;
    if (String(address.hubMemberId) !== String(owner)) return unavailable;
    return { status: "available", hubMemberId: address.hubMemberId, relayUrl: address.relayUrl };
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  /** Sends again when the list was not taken, or the switch or the devices changed. */
  async look(): Promise<void> {
    this.sweep();
    const held = this.#load();
    const current = this.#sendKey(this.#fingerprints());
    if (
      held.unpublished !== true &&
      current === this.#lastSent &&
      this.#now() - this.#lastSentAt < RELAY_ADDRESS_REFRESH_MS
    )
      return;
    await this.publish();
  }

  /**
   * The entrance asks to open one device's tunnel. Every check is made here
   * again: the switch, the pause, the device list and the tunnel cap.
   */
  openLocalTunnel(input: {
    readonly deviceFingerprint: string;
  }):
    | { readonly status: "accepted"; readonly tunnel: RelayTunnelEnd }
    | { readonly status: "refused"; readonly kind: RelayTunnelRefusal } {
    if (!this.#options.relayGranted()) return { status: "refused", kind: "relay-not-granted" };
    if (this.#options.paused()) return { status: "refused", kind: "remote-access-paused" };
    if (!this.#fingerprints().includes(input.deviceFingerprint)) {
      return { status: "refused", kind: "device-not-listed" };
    }
    let open = 0;
    for (const streams of this.#streams.values()) open += streams.size;
    if (open >= TUNNELS_MAX) return { status: "refused", kind: "busy" };
    const facts: RequestTransportFacts = {
      listenerTrust: "remote",
      sourceClass: "tailscale",
      sourceKey: createHash("sha256").update(`relay|${input.deviceFingerprint}`).digest("hex"),
      relayed: true,
      relayedDeviceFingerprint: input.deviceFingerprint,
    };
    let closed = false;
    let hubEvents: WebSocketPeerEvents | undefined;
    let localEvents: WebSocketPeerEvents | undefined;
    const localPeer: WebSocketPeer = {
      send: (message: WebSocketMessage) => {
        if (!closed) hubEvents?.message(message);
      },
      close: (code: number, reason: string) => {
        if (closed) return;
        closed = true;
        hubEvents?.closed(code, reason);
      },
    };
    const endpoint = {
      start: (events: WebSocketPeerEvents) => {
        if (closed) {
          events.closed(1000, "");
          return;
        }
        hubEvents = events;
        localEvents = this.#servePeer(localPeer, input.deviceFingerprint, facts);
      },
      send: (message: WebSocketMessage) => {
        if (!closed) localEvents?.message(message);
      },
      close: (code: number, reason: string) => {
        if (closed) return;
        closed = true;
        localEvents?.closed(code, reason);
      },
    };
    return { status: "accepted", tunnel: { endpoint, head: Buffer.alloc(0) } };
  }

  #servePeer(
    client: WebSocketPeer,
    deviceFingerprint: string,
    facts: RequestTransportFacts,
  ): WebSocketPeerEvents {
    const { stream, events } = webSocketByteStream(client);
    const held = this.#streams.get(deviceFingerprint) ?? new Set<Duplex>();
    held.add(stream);
    this.#streams.set(deviceFingerprint, held);
    stream.once("close", () => {
      held.delete(stream);
      if (held.size === 0 && this.#streams.get(deviceFingerprint) === held) {
        this.#streams.delete(deviceFingerprint);
      }
    });
    if (!this.#options.serve(stream, facts)) stream.destroy();
    return events;
  }

  #load(): SpokeRelayState {
    return this.#options.state.load().relays ?? EMPTY;
  }

  #save(relays: SpokeRelayState): void {
    this.#options.state.save({ ...this.#options.state.load(), relays });
  }
}

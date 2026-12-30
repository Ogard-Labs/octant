// The device relay at this computer's public entrance. A device opens a
// WebSocket there, signs the challenge with the device key it paired with, and
// names this computer. It is admitted only when the person let that key through,
// and its tunnel then carries the bytes both ways. The bytes are the device's
// own TLS to this computer's listener: this half reads none of them and learns
// only which device connected, when, and how much.

import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  HubMemberId,
  PUBLIC_ENTRANCE_MAX_RELAY_TUNNELS,
  RELAY_OPENED_MESSAGE,
  RELAY_REFUSED_CLOSE_CODE,
  RELAY_UNAVAILABLE_CLOSE_CODE,
  decodeRelayAdmission,
  relayAdmissionPayload,
  type AuditActingPrincipal,
  type HubRelayDevicesReceipt,
  type RelayAddress,
  type HubMembershipChangedPayload,
  type HubRelayDevicesUpdate,
  type RelayAdmission,
} from "@octant/contracts";
import { relayUrlForPublicOrigin } from "@octant/domain";
import { Schema } from "effect";
import {
  WebSocketEndpoint,
  isWebSocketKey,
  webSocketAcceptFor,
  type WebSocketLivenessOptions,
  type WebSocketMessage,
  type WebSocketPeer,
  type WebSocketPeerEvents,
} from "../webSocketRelay";
import { publicKeyFingerprint, verifySignature } from "./hubCrypto";
import { hubPublicOrigin } from "./hubPublicOrigin";
import type { HubRelayHubState, HubState, HubStatePort } from "./hubStateStore";

const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
/** Admission is a short signed JSON message; keep pre-admission frames tiny until verified. */
export const RELAY_ADMISSION_MAX_MESSAGE_BYTES = 4 * 1024;
/** One relayed message is one TLS record or a few; far above that is not a device. */
export const RELAY_MAX_MESSAGE_BYTES = 1024 * 1024;
const ADMISSION_TIMEOUT_MS = 10_000;

/** One end of a carrying tunnel on the target host, remote or local. */
export interface RelayTunnelEndpoint extends WebSocketPeer {
  readonly start: (events: WebSocketPeerEvents, head: Uint8Array) => void;
}

/** The far end of one tunnel, on the host the device asked for, not yet reading. */
export interface RelayTunnelEnd {
  readonly endpoint: RelayTunnelEndpoint;
  readonly head: Buffer;
}

export interface HubRelayServiceOptions {
  readonly state: HubStatePort;
  /** Whether this computer serves its public entrance now. */
  readonly serving: () => boolean;
  readonly hubMemberId: () => string;
  /** Opens the tunnel; undefined when it was refused. */
  readonly openTunnel: (
    targetMemberId: string,
    deviceFingerprint: string,
  ) => Promise<RelayTunnelEnd | undefined>;
  readonly record: (change: HubMembershipChangedPayload) => void;
  /** Where devices open this relay, while it is known. */
  readonly address?: () => RelayAddress | undefined;
  readonly maxTunnels?: number;
  readonly admissionTimeoutMs?: number;
  readonly liveness?: WebSocketLivenessOptions;
}

export interface HubRelayStatus {
  readonly enabled: boolean;
  readonly hosts: number;
  readonly tunnels: number;
}

const EMPTY: HubRelayHubState = { enabled: false, hosts: [] };

function sameKeys(held: ReadonlyArray<string>, sent: ReadonlyArray<string>): boolean {
  const keys = new Set(held);
  const next = new Set(sent);
  return keys.size === next.size && [...next].every((key) => keys.has(key));
}

function refuseUpgrade(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
}

/**
 * Where this computer's paired devices open its relay: `/relay/v1` behind its
 * public origin. Undefined while the relay switch is
 * off or that origin is not known.
 */
export function hubRelayAddress(
  state: HubState,
  hubMemberId: string,
  funnelName?: string,
): RelayAddress | undefined {
  if (state.relayHub?.enabled !== true) return undefined;
  const origin = hubPublicOrigin(state, hubMemberId, funnelName);
  if (origin === undefined) return undefined;
  return { hubMemberId: decodeMemberId(hubMemberId), relayUrl: relayUrlForPublicOrigin(origin) };
}

export class HubRelayService {
  readonly #options: HubRelayServiceOptions;
  /** Every open device end: admitting or carrying. Closed together when the relay stops. */
  readonly #open = new Map<
    WebSocketPeer,
    {
      readonly end: (code: number, reason: string) => void;
      /** Set once admitted: whose list let it through, so withdrawing that key ends it. */
      carries?: { readonly target: string; readonly fingerprint: string };
    }
  >();
  #tunnels = 0;

  constructor(options: HubRelayServiceOptions) {
    this.#options = options;
  }

  status(): HubRelayStatus {
    const held = this.#load();
    return { enabled: held.enabled, hosts: held.hosts.length, tunnels: this.#tunnels };
  }

  setEnabled(
    enabled: boolean,
    principal: AuditActingPrincipal,
  ): { readonly status: "changed"; readonly enabled: boolean } {
    this.#save({ ...this.#load(), enabled });
    this.#options.record({ change: "relay-switch-changed", actingPrincipal: principal });
    if (!enabled) this.closeAll();
    return { status: "changed", enabled };
  }

  /** Ends every relay at once: the switch went off, or remote access paused. */
  closeAll(): void {
    for (const open of this.#open.values()) open.end(1001, "relay closed");
  }

  /**
   * Ends what should no longer carry: everything when the switch or the
   * entrance is off, and each tunnel whose device key was withdrawn. Withdrawing permission ends a tunnel already open,
   * not only the next one.
   */
  sweep(): void {
    if (!this.#enabled() || !this.#options.serving()) {
      this.closeAll();
      return;
    }
    for (const open of this.#open.values()) {
      if (
        open.carries !== undefined &&
        !this.#listed(open.carries.target, open.carries.fingerprint)
      ) {
        open.end(1001, "relay withdrawn");
      }
    }
  }

  /**
   * Replaces the device keys the person lets through; an empty list withdraws
   * them. A list already held is neither saved nor journaled.
   */
  receiveDevices(memberId: string, update: HubRelayDevicesUpdate): HubRelayDevicesReceipt {
    const held = this.#load();
    const listed = held.hosts.find((host) => String(host.memberId) === memberId)?.fingerprints;
    if (!sameKeys(listed ?? [], update.fingerprints)) {
      const others = held.hosts.filter((host) => String(host.memberId) !== memberId);
      this.#save({
        ...held,
        hosts:
          update.fingerprints.length === 0
            ? others
            : [
                ...others,
                { memberId: decodeMemberId(memberId), fingerprints: update.fingerprints },
              ],
      });
      this.#options.record({
        change: "relay-devices-received",
        actingPrincipal: { kind: "peer", memberId: decodeMemberId(memberId) },
        memberId: decodeMemberId(memberId),
      });
    }
    this.sweep();
    const relay = this.#options.address?.();
    return {
      status: "recorded",
      count: update.fingerprints.length,
      ...(relay === undefined ? {} : { relay }),
    };
  }

  /** The entrance's relay route; absent while the switch or the entrance is off. */
  handler(): ((request: IncomingMessage, socket: Duplex, head: Buffer) => void) | undefined {
    if (!this.#enabled() || !this.#options.serving()) return undefined;
    return (request, socket, head) => this.#upgrade(request, socket, head);
  }

  #enabled(): boolean {
    return this.#load().enabled;
  }

  #listed(targetMemberId: string, fingerprint: string): boolean {
    return this.#load().hosts.some(
      (host) => String(host.memberId) === targetMemberId && host.fingerprints.includes(fingerprint),
    );
  }

  #upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => undefined);
    const key = request.headers["sec-websocket-key"];
    if (
      request.headers.upgrade?.toLowerCase() !== "websocket" ||
      !isWebSocketKey(key) ||
      request.headers["sec-websocket-version"] !== "13"
    ) {
      refuseUpgrade(socket, "400 Bad Request");
      return;
    }
    const maxTunnels = this.#options.maxTunnels ?? PUBLIC_ENTRANCE_MAX_RELAY_TUNNELS;
    // Count pending admitting sockets alongside carrying tunnels so unauthenticated
    // upgrades cannot pile up past the tunnel cap.
    if (this.#tunnels >= maxTunnels || this.#open.size >= maxTunnels) {
      refuseUpgrade(socket, "503 Service Unavailable");
      return;
    }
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
    const transport = socket as Duplex & {
      setTimeout(timeout: number): unknown;
      setNoDelay(noDelay?: boolean): unknown;
      setKeepAlive?(enable?: boolean, initialDelay?: number): unknown;
    };
    if (typeof transport.setTimeout !== "function") {
      socket.destroy();
      return;
    }
    const device = new WebSocketEndpoint(transport, "server", RELAY_ADMISSION_MAX_MESSAGE_BYTES);
    const events = this.#attachPeer(device, maxTunnels);
    device.start(events, head);
  }

  #attachPeer(device: WebSocketPeer, maxTunnels: number): WebSocketPeerEvents {
    // Keep pre-admission frames tiny until the device proves it holds a listed key.
    device.setMaxMessageBytes?.(RELAY_ADMISSION_MAX_MESSAGE_BYTES);
    const challenge = randomBytes(32).toString("base64url");
    const hubMemberId = this.#options.hubMemberId();
    let phase: "admitting" | "opening" | "carrying" | "ended" = "admitting";
    let host: RelayTunnelEndpoint | undefined;
    let counted = false;
    const end = (code: number, reason: string) => {
      if (phase === "ended") return;
      phase = "ended";
      clearTimeout(timer);
      this.#open.delete(device);
      if (counted) this.#tunnels -= 1;
      counted = false;
      device.close(code, reason);
      host?.close(1000, "");
    };
    const open: { end: typeof end; carries?: { target: string; fingerprint: string } } = { end };
    this.#open.set(device, open);
    const timer = setTimeout(
      () => end(RELAY_REFUSED_CLOSE_CODE, "refused"),
      this.#options.admissionTimeoutMs ?? ADMISSION_TIMEOUT_MS,
    );
    timer.unref?.();
    device.send({
      text: true,
      data: Buffer.from(JSON.stringify({ challenge, hubMemberId })),
    });
    return {
      message: (message) => {
        if (phase === "carrying") {
          if (!message.text) host?.send(message);
          return;
        }
        if (phase !== "admitting") return;
        phase = "opening";
        void this.#admit(message, challenge, hubMemberId)
          .then(async (admitted) => {
            if (phase !== "opening") return;
            if (admitted === undefined) {
              end(RELAY_REFUSED_CLOSE_CODE, "refused");
              return;
            }
            if (this.#tunnels >= maxTunnels) {
              end(RELAY_UNAVAILABLE_CLOSE_CODE, "busy");
              return;
            }
            this.#tunnels += 1;
            counted = true;
            open.carries = {
              target: String(admitted.targetMemberId),
              fingerprint: admitted.fingerprint,
            };
            const far = await this.#options
              .openTunnel(String(admitted.targetMemberId), admitted.fingerprint)
              .catch(() => undefined);
            if (far === undefined || phase !== "opening") {
              far?.endpoint.close(1000, "");
              end(RELAY_UNAVAILABLE_CLOSE_CODE, "unavailable");
              return;
            }
            host = far.endpoint;
            clearTimeout(timer);
            device.setMaxMessageBytes?.(RELAY_MAX_MESSAGE_BYTES);
            phase = "carrying";
            far.endpoint.start(
              {
                message: (inner: WebSocketMessage) => {
                  if (!inner.text) device.send(inner);
                },
                closed: () => end(1000, ""),
              },
              far.head,
            );
            device.enableLiveness?.(this.#options.liveness);
            far.endpoint.enableLiveness?.(this.#options.liveness);
            device.send({ text: true, data: Buffer.from(RELAY_OPENED_MESSAGE) });
          })
          .catch(() => {
            end(RELAY_UNAVAILABLE_CLOSE_CODE, "unavailable");
          });
      },
      closed: () => end(1000, ""),
    };
  }

  /** The device's answer, if it names a host that listed this key and the key signed the challenge. */
  async #admit(
    message: WebSocketMessage,
    challenge: string,
    hubMemberId: string,
  ): Promise<(RelayAdmission & { readonly fingerprint: string }) | undefined> {
    if (!message.text) return undefined;
    let admission: RelayAdmission;
    try {
      admission = decodeRelayAdmission(JSON.parse(Buffer.from(message.data).toString("utf8")));
    } catch {
      return undefined;
    }
    const fingerprint = publicKeyFingerprint(admission.deviceSpki);
    if (!this.#listed(String(admission.targetMemberId), fingerprint)) return undefined;
    const signed = verifySignature({
      payload: relayAdmissionPayload({
        challenge,
        targetMemberId: String(admission.targetMemberId),
        hubMemberId,
      }),
      signature: admission.signature,
      publicKey: admission.deviceSpki,
    });
    return signed ? { ...admission, fingerprint } : undefined;
  }

  #load(): HubRelayHubState {
    return this.#options.state.load().relayHub ?? EMPTY;
  }

  #save(relayHub: HubRelayHubState): void {
    this.#options.state.save({ ...this.#options.state.load(), relayHub });
  }
}

// This computer's waiting connection to Octant Connect, and the connections it
// carries for paired devices. The computer dials out for both, so nothing
// listens for the internet here. Connect only says that a device wants in:
// this side asks the device to prove its pairing key itself, and serves no
// byte before that holds. Rules: docs/design/octant-connect.md.

import { createHash, randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import {
  CONNECT_BEAT_MS,
  CONNECT_CLOSE,
  CONNECT_CONNECTIONS_PER_COMPUTER,
  CONNECT_REACH_MAX_DEVICES,
  CONNECT_ROUTES,
  decodeConnectDeviceAnswer,
  decodeConnectJoined,
  type ConnectCarryMessage,
  type ConnectDeviceChallenge,
  type ConnectHostRefusalKind,
  type ConnectReach,
} from "@octant/contracts/octant-connect";
import {
  decodeConnectCircleContactMessage,
  type ConnectCircleContactMessage,
  type ConnectIntroduced,
  type ConnectIntroduction,
  type ConnectIntroductionAnswer,
} from "@octant/contracts/octant-connect-circle";
import { connectDevicePayload } from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "../hub/hubCrypto";
import { drainRelayedConnection, RelayedConnectionRoom } from "../relayedConnection";
import type { RequestTransportFacts } from "../server";
import { connectCarriedStream, type ConnectCarriedStream } from "./connectCarriedStream";
import type { ConnectKey } from "./connectKey";

export type ConnectWebSocketConstructor = new (url: string) => WebSocket;

export interface ConnectContactOptions {
  readonly address: string;
  readonly key: ConnectKey;
  readonly WebSocket: ConnectWebSocketConstructor;
  readonly now: () => number;
  readonly hostId: () => string;
  /** The devices that may come through now, as Connect is told and as each connection is checked. */
  readonly reach: () => ConnectReach;
  /** Runs before each dial: tells Connect this computer's entry, and learns whether it still knows the key. */
  readonly introduce: () => Promise<"ok" | ConnectHostRefusalKind>;
  /** Connect no longer knows this key. */
  readonly ended: () => void;
  /** The circle, or a request to be let into it, changed. */
  readonly circleChanged: () => void;
  /** Another of the person's computers wrote something in the artifact library. */
  readonly libraryChanged: () => void;
  /** Something is new in what the person shares or is given, or somebody asked to be let in. */
  readonly sharesChanged: () => void;
  /** An accepted device asks this computer to add it. */
  readonly answer: (introduction: ConnectIntroduction) => Promise<ConnectIntroductionAnswer>;
  /** Serves one device's bytes as the private listener does; false while it is off. */
  readonly serve: (stream: Duplex, facts: RequestTransportFacts) => boolean;
  /** Only tests shorten these. */
  readonly timing?: { readonly retryMs?: number; readonly silenceMs?: number };
}

const RETRY_FIRST_MS = 1_000;
const RETRY_LONGEST_MS = 60_000;
/** Another process answers for this key, such as a copied data folder; taking it back at once would only trade places. */
const REPLACED_RETRY_MS = 5 * 60_000;
const SILENCE_MS = CONNECT_BEAT_MS * 2 + 5_000;
const OPENING_TIMEOUT_MS = 10_000;
/**
 * Connect opens nothing past its limit and tells this computer nothing of what
 * it turned away, so those that only wait leave half of the places free.
 */
const CARRIED_WITH_ROOM = CONNECT_CONNECTIONS_PER_COMPUTER / 2;

const sameReach = (left: ConnectReach | undefined, right: ConnectReach) =>
  left !== undefined &&
  left.reachable === right.reachable &&
  left.circle === right.circle &&
  left.library === right.library &&
  left.shares === right.shares &&
  left.fingerprints.join() === right.fingerprints.join();

export class ConnectContact {
  readonly #options: ConnectContactOptions;
  readonly #streams = new Map<string, Set<Duplex>>();
  readonly #room = new RelayedConnectionRoom(CARRIED_WITH_ROOM);
  /** Connections of a device whose key just changed, still carrying the answer that says so, by its old key. */
  readonly #answering = new Map<Duplex, string>();
  /** Connections still being opened; a Connect that asks for thousands gets no more than the limit. */
  readonly #opening = new Set<WebSocket>();
  #socket: WebSocket | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #told: ConnectReach | undefined;
  #attempt = 0;
  #connected = false;
  #stopped = false;
  #problem: ConnectHostRefusalKind | undefined;

  constructor(options: ConnectContactOptions) {
    this.#options = options;
    void this.#dial();
  }

  get connected(): boolean {
    return this.#connected;
  }

  get problem(): ConnectHostRefusalKind | undefined {
    return this.#problem;
  }

  /**
   * Tells Connect who may come through now, and ends what no longer may.
   * `after-response` lets a device that just changed its own key read the
   * receipt first.
   */
  reachChanged(mode: "immediate" | "after-response" = "immediate"): void {
    const reach = this.#options.reach();
    for (const [fingerprint, streams] of this.#streams) {
      if (reach.reachable && reach.fingerprints.includes(fingerprint)) continue;
      for (const stream of streams) {
        const drains = mode === "after-response" && drainRelayedConnection(stream);
        if (drains && !stream.destroyed) {
          this.#answering.set(stream, fingerprint);
          continue;
        }
        this.#answering.delete(stream);
        stream.destroy();
      }
    }
    this.#tellReach();
  }

  /**
   * Connect ends a connection as soon as its key leaves the list, so an old key
   * stays on it until the answer on its last connection has gone out. It opens
   * nothing meanwhile: this computer asks its own list, not what Connect was told.
   */
  #reachToTell(): ConnectReach {
    const reach = this.#options.reach();
    const old = [...new Set(this.#answering.values())].filter(
      (fingerprint) => !reach.fingerprints.includes(fingerprint),
    );
    if (!reach.reachable || old.length === 0) return reach;
    const fingerprints = [...reach.fingerprints, ...old].slice(0, CONNECT_REACH_MAX_DEVICES);
    return { ...reach, fingerprints };
  }

  #tellReach(): void {
    if (!this.#connected) return;
    const reach = this.#reachToTell();
    if (sameReach(this.#told, reach)) return;
    this.#told = reach;
    this.#socket?.send(JSON.stringify(reach));
  }

  /** Ends the contact and every connection it carries. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#connected = false;
    this.#socket?.close(1000);
    this.#socket = undefined;
    this.#endCarried();
  }

  #endCarried(): void {
    for (const socket of this.#opening) socket.close(1000);
    this.#opening.clear();
    for (const streams of this.#streams.values()) for (const stream of streams) stream.destroy();
    this.#streams.clear();
    this.#answering.clear();
  }

  #after(ms: number, run: () => void): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(run, ms);
    this.#timer.unref?.();
  }

  #retry(wait?: number): void {
    if (this.#stopped) return;
    const first = this.#options.timing?.retryMs ?? RETRY_FIRST_MS;
    const longest = Math.min(RETRY_LONGEST_MS, first * 2 ** this.#attempt);
    this.#attempt = Math.min(this.#attempt + 1, 10);
    // Spread out, so a restarted service does not meet every computer at once.
    this.#after(wait ?? longest * (0.5 + Math.random() / 2), () => void this.#dial());
  }

  async #dial(): Promise<void> {
    const { address, key, now } = this.#options;
    const met = await this.#options.introduce().catch(() => "unavailable" as const);
    if (this.#stopped) return;
    if (met === "not-signed-in") {
      this.stop();
      this.#options.ended();
      return;
    }
    if (met !== "ok") {
      this.#problem = met;
      this.#retry();
      return;
    }
    let socket: WebSocket;
    try {
      socket = new this.#options.WebSocket(`${socketOrigin(address)}${CONNECT_ROUTES.contact}`);
    } catch {
      this.#problem = "unreachable";
      this.#retry();
      return;
    }
    socket.binaryType = "arraybuffer";
    this.#socket = socket;
    const lost = (problem: ConnectHostRefusalKind = "unreachable", wait?: number) => {
      if (this.#socket !== socket) return;
      this.#socket = undefined;
      this.#connected = false;
      this.#told = undefined;
      this.#problem = problem;
      this.#retry(wait);
    };
    const heard = () => {
      this.#after(this.#options.timing?.silenceMs ?? SILENCE_MS, () => {
        // Nothing for two beats: the network went away without saying so, and
        // what it carried went with it.
        socket.close();
        this.#endCarried();
        lost();
      });
    };
    heard();
    socket.addEventListener("open", () => {
      const reach = this.#reachToTell();
      this.#told = reach;
      socket.send(key.hello(address, CONNECT_ROUTES.contact, reach, now()));
    });
    socket.addEventListener("message", (event) => {
      if (this.#socket !== socket) return;
      let message: ConnectCircleContactMessage;
      try {
        message = decodeConnectCircleContactMessage(event.data);
      } catch {
        socket.close();
        lost("not-connect");
        return;
      }
      heard();
      if (message.kind === "ready") {
        this.#connected = true;
        this.#attempt = 0;
        this.#problem = undefined;
        // What changed while the first message was on its way, here or there:
        // Connect tells of a change only to whoever is in contact by then.
        this.#tellReach();
        this.#options.circleChanged();
        this.#options.libraryChanged();
        this.#options.sharesChanged();
      } else if (message.kind === "connection") {
        this.#open(message.connectionId, message.pairingKeyFingerprint);
      } else if (message.kind === "circle") {
        this.#options.circleChanged();
      } else if (message.kind === "library") {
        this.#options.libraryChanged();
      } else if (message.kind === "shares") {
        this.#options.sharesChanged();
      } else if (message.kind === "introduction") {
        const { introductionId } = message;
        void this.#options.answer(message.introduction).then(
          (answer) => {
            const introduced: ConnectIntroduced = { kind: "introduced", introductionId, answer };
            if (this.#socket === socket) socket.send(JSON.stringify(introduced));
          },
          () => undefined,
        );
      }
    });
    socket.addEventListener("close", ({ code }) => {
      if (code === CONNECT_CLOSE.clockDiffers) lost("clock-differs");
      else lost("unreachable", code === CONNECT_CLOSE.replaced ? REPLACED_RETRY_MS : undefined);
    });
    socket.addEventListener("error", () => lost());
  }

  #allows(fingerprint: string): boolean {
    const reach = this.#options.reach();
    return reach.reachable && reach.fingerprints.includes(fingerprint);
  }

  /** One device's connection: joined by Connect, then asked by this computer to prove its pairing key. */
  #open(connectionId: string, fingerprint: string): void {
    const { address, key, now } = this.#options;
    let carried = 0;
    for (const streams of this.#streams.values()) carried += streams.size;
    if (carried + this.#opening.size >= CONNECT_CONNECTIONS_PER_COMPUTER) return;
    if (!this.#allows(fingerprint)) return;
    const socket = new this.#options.WebSocket(`${socketOrigin(address)}${CONNECT_ROUTES.serve}`);
    socket.binaryType = "arraybuffer";
    this.#opening.add(socket);
    const challenge: ConnectDeviceChallenge = {
      kind: "challenge",
      challenge: randomBytes(32).toString("base64url"),
      hostId: this.#options.hostId() as ConnectDeviceChallenge["hostId"],
      connectAddress: address as ConnectDeviceChallenge["connectAddress"],
      connectionId: connectionId as ConnectDeviceChallenge["connectionId"],
    };
    let stage: "joining" | "asked" | "carrying" | "ended" = "joining";
    let carry: ConnectCarriedStream | undefined;
    const end = () => {
      if (stage === "ended") return;
      stage = "ended";
      clearTimeout(timer);
      this.#opening.delete(socket);
      if (carry === undefined) return socket.close(1000);
      carry.closed();
      // Closed at both ends, so Connect has everything that was sent on it.
      if (this.#answering.delete(carry.stream)) this.#tellReach();
    };
    const timer = setTimeout(end, OPENING_TIMEOUT_MS);
    timer.unref?.();
    socket.addEventListener("open", () =>
      socket.send(key.hello(address, CONNECT_ROUTES.serve, { connectionId }, now())),
    );
    socket.addEventListener("close", end);
    socket.addEventListener("error", end);
    socket.addEventListener("message", ({ data }) => {
      if (stage === "carrying") return carry?.message(data);
      if (stage === "ended") return;
      try {
        if (stage === "joining") {
          if (decodeConnectJoined(data).connectionId !== connectionId) return end();
          stage = "asked";
          socket.send(JSON.stringify(challenge));
          return;
        }
        const answer = decodeConnectDeviceAnswer(data);
        const proved =
          publicKeyFingerprint(answer.deviceSpki) === fingerprint &&
          verifySignature({
            payload: connectDevicePayload(challenge),
            signature: answer.signature,
            publicKey: answer.deviceSpki,
          });
        // Asked again: the person may have removed the device meanwhile.
        if (!proved || !this.#allows(fingerprint)) return end();
      } catch {
        return end();
      }
      stage = "carrying";
      clearTimeout(timer);
      this.#opening.delete(socket);
      carry = connectCarriedStream(socket);
      socket.send(JSON.stringify({ kind: "open" } satisfies ConnectCarryMessage));
      this.#carry(carry.stream, fingerprint);
    });
  }

  #carry(stream: Duplex, fingerprint: string): void {
    const held = this.#streams.get(fingerprint) ?? new Set<Duplex>();
    held.add(stream);
    this.#streams.set(fingerprint, held);
    this.#room.add(stream);
    stream.once("close", () => {
      held.delete(stream);
      if (held.size === 0 && this.#streams.get(fingerprint) === held) {
        this.#streams.delete(fingerprint);
      }
    });
    const served = this.#options.serve(stream, {
      listenerTrust: "remote",
      // It came in over this computer's own outgoing connection. Every rule
      // for a relayed request follows from the two marks below.
      sourceClass: "lan-private",
      // Its own admission budget, so one device cannot spend another's.
      sourceKey: createHash("sha256").update(`connect|${fingerprint}`).digest("hex"),
      relayed: true,
      relayedDeviceFingerprint: fingerprint,
    });
    if (!served) stream.destroy();
  }
}

function socketOrigin(address: string): string {
  return address.replace(/^http/, "ws");
}

// The Node implementation of the listener trust rule: a TLS connection to a
// paired host's private listener that carries nothing until the resolved
// address, the connected peer, and the served certificate have passed
// `remoteListenerTrust`. It imports Node modules, so the package barrel does
// not export it and browser and phone bundles never load it.

import { createHash, type X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  Agent as HttpAgent,
  request as httpRequest,
  type ClientRequestArgs,
  type IncomingMessage,
} from "node:http";
import { connect as connectTcp, isIP, type Socket } from "node:net";
import { Duplex } from "node:stream";
import { connect as connectTls, type TLSSocket } from "node:tls";
import { OCTANT_TLS_KEY_EXCHANGE_GROUPS } from "@octant/contracts";
import { openRelayTunnel, type RelayRoute, type RelayTunnel } from "./relayTunnel";
import { LISTENER_KEY_TRANSITION_HEADER } from "@octant/domain";
import type { KeptListenerConnections } from "./keptListenerConnections";
import {
  createExchangeListenerFetch,
  type ListenerConnection as ExchangeConnection,
  type ListenerFetch,
  type PinnedListenerExchangeOpening,
  type PinnedListenerExchangePort,
} from "./pinnedListenerExchange";
import { listenerTrustAfterResponse } from "./listenerKeyTransition";
import {
  judgeListenerAddresses,
  judgeListenerCertificate,
  listenerPinFromSha256,
  ListenerTrustRefused,
  ListenerUnreachable,
  type ListenerOriginTrust,
  type ListenerTrustRefusal,
} from "./remoteListenerTrust";

/** How long a listener has to finish the TLS handshake before the client gives up. */
export const LISTENER_HANDSHAKE_TIMEOUT_MS = 10_000;

export type ListenerConnection =
  | {
      readonly status: "connected";
      readonly socket: TLSSocket;
      /** The trust to store for the origin from now on; a staged trust that passed is now current. */
      readonly trust: ListenerOriginTrust;
    }
  | { readonly status: "refused"; readonly reason: ListenerTrustRefusal }
  /**
   * The listener could not be reached or did not complete a TLS 1.3
   * handshake the client could judge; nothing was sent. Retrying is safe.
   */
  | {
      readonly status: "failed";
      readonly reason: "unreachable" | "handshake-failed";
      /** Which step did not answer: the name, the dial, or the hub's relay. */
      readonly stage?: "address" | "reach" | "relay";
    };

export interface ListenerConnectionOptions {
  /** Exactly an HTTPS origin, as stored with the pairing record. */
  readonly origin: string;
  /**
   * The origin the pairing was made on, which a key transition names. A host
   * announces its transition on every address it serves, so a route other
   * than the paired origin still stages it. The route's own origin when absent.
   */
  readonly pairedOrigin?: string;
  readonly trust: ListenerOriginTrust;
  readonly now?: () => number;
  readonly hostId?: string;
  /**
   * Reuse verified TLS sockets across consecutive requests from a long-lived
   * caller. Defaults to `false` so one-shot callers close sockets promptly
   * instead of leaving idle connections open on the listener.
   */
  readonly keepAlive?: boolean;
  /** How long dialling and the handshake may each take, when shorter than the usual limit. */
  readonly timeoutMs?: number;
  /** Persist before a new key carries a request; reject if the pairing was forgotten or replaced. */
  readonly onTrust?: (
    previous: ListenerOriginTrust,
    next: ListenerOriginTrust,
  ) => Promise<void> | void;
}

export type ServedListenerPin =
  | { readonly status: "served"; readonly pin: string }
  | { readonly status: "refused"; readonly reason: ListenerTrustRefusal }
  | { readonly status: "failed" };

/**
 * Reads the pin of the key a listener serves, for a computer nothing is known
 * about yet, and closes the connection. The address and the connected peer
 * pass the same rule as any other connection, and no request byte is sent.
 * The pin is only what answered at that address: it says nothing about who
 * holds the key, so a caller may hold its next connection to it and may never
 * store it. Pairing takes its pin from a pairing code instead.
 */
export function readServedListenerPin(input: {
  readonly origin: string;
  readonly timeoutMs: number;
}): Promise<ServedListenerPin> {
  return readServedListenerPinOver(input.origin, systemNetwork(input.timeoutMs));
}

/**
 * The network a connection uses. Product callers always get the system's;
 * only tests replace it, through `testOnlyListenerTls`, so no product caller
 * can route around the address rule or add a trust root.
 */
interface ListenerNetwork {
  /** Every address the name resolves to. */
  readonly resolve: (hostname: string) => Promise<ReadonlyArray<string>>;
  /** Opens TCP to the judged address. The peer it reaches is judged again. */
  readonly dial: (address: string, port: number) => Promise<Socket>;
  /** Platform trust roots in PEM; Node's bundled roots when absent. Never read for a pinned trust. */
  readonly platformRoots?: ReadonlyArray<string>;
  readonly handshakeTimeoutMs: number;
}

function systemNetwork(timeoutMs: number): ListenerNetwork {
  return {
    resolve: resolveAll,
    dial: (address, port) => dialTcp(address, port, timeoutMs),
    handshakeTimeoutMs: timeoutMs,
  };
}

const SYSTEM_NETWORK = systemNetwork(LISTENER_HANDSHAKE_TIMEOUT_MS);

/**
 * Connects to a listener origin under its stored trust. A refusal or a
 * failure is a value and the socket is already closed; only an origin that is
 * not exactly an HTTPS origin, which no pairing record holds, throws.
 */
export async function connectListener(
  options: ListenerConnectionOptions,
): Promise<ListenerConnection> {
  const connection = await connectListenerOver(options, SYSTEM_NETWORK);
  if (
    connection.status === "connected" &&
    JSON.stringify(options.trust) !== JSON.stringify(connection.trust)
  ) {
    try {
      await options.onTrust?.(options.trust, connection.trust);
    } catch (error) {
      connection.socket.destroy();
      throw error;
    }
  }
  return connection;
}

/**
 * Replaceable network seams, for tests only. A test in this package refuses
 * any non-test source that names this export.
 */
export const testOnlyListenerTls = {
  connectListenerOver,
  secureListenerSocket,
  createListenerFetchOver,
  readServedListenerPinOver,
} as const;

/**
 * A `fetch` that reaches one listener origin, each request over its own
 * connection that passed the origin's trust. A refusal throws
 * `ListenerTrustRefused` before any request byte is sent; an unreachable
 * listener throws a `TypeError`, as the platform `fetch` does. It never
 * follows a redirect and refuses a URL on any other origin.
 */
export function createListenerFetch(options: ListenerConnectionOptions): ListenerFetch {
  return createListenerFetchOver(
    options,
    options.timeoutMs === undefined ? SYSTEM_NETWORK : systemNetwork(options.timeoutMs),
  );
}

/** Responses to these statuses carry no body, and `Response` refuses one. */
const BODYLESS_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

/**
 * HTTP keep-alive agent whose sockets can only come from the verified listener
 * handshake for this single origin — never from default Node dialling.
 */
class VerifiedListenerAgent extends HttpAgent {
  readonly #origin: string;
  readonly #openSocket: () => Promise<TLSSocket>;

  constructor(origin: string, openSocket: () => Promise<TLSSocket>) {
    super({
      keepAlive: true,
      keepAliveMsecs: 15_000,
      // Leave concurrent active sockets uncapped so long-lived event streams
      // never starve ordinary RPC commands while idle sockets stay bounded.
      maxSockets: Number.POSITIVE_INFINITY,
      maxFreeSockets: 4,
    });
    this.#origin = origin;
    this.#openSocket = openSocket;
  }

  override getName(): string {
    return this.#origin;
  }

  override createConnection(
    _options: ClientRequestArgs,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    if (callback === undefined) {
      throw new TypeError("Verified listener connections require an asynchronous callback.");
    }
    this.#openSocket().then(
      (socket) => callback(null, socket),
      (error: unknown) =>
        callback(error instanceof Error ? error : new Error(String(error)), null as never),
    );
    return undefined;
  }
}

function createListenerFetchOver(
  options: ListenerConnectionOptions,
  network: ListenerNetwork,
): ListenerFetch {
  let trust = options.trust;
  const directErrors = new WeakSet<object>();
  let keepAliveAgent: VerifiedListenerAgent | undefined;

  const remember = async (
    previous: ListenerOriginTrust,
    next: ListenerOriginTrust,
  ): Promise<void> => {
    if (JSON.stringify(trust) === JSON.stringify(next)) return;
    if (JSON.stringify(trust) !== JSON.stringify(previous))
      throw new TypeError("The computer's listener trust changed.");
    await options.onTrust?.(previous, next);
    trust = next;
    // Drop any pooled sockets negotiated under the previous trust record.
    keepAliveAgent?.destroy();
    keepAliveAgent = undefined;
  };

  const openVerifiedSocket = async (): Promise<TLSSocket> => {
    const previous = trust;
    const connection = await connectListenerOver({ ...options, trust: previous }, network);
    if (connection.status === "refused") throw new ListenerTrustRefused(connection.reason);
    if (connection.status === "failed") {
      throw new ListenerUnreachable(
        connection.reason === "handshake-failed" ? "certificate" : (connection.stage ?? "reach"),
      );
    }
    const socket = connection.socket;
    try {
      await remember(previous, connection.trust);
    } catch (error) {
      socket.destroy();
      if (typeof error === "object" && error !== null) directErrors.add(error);
      throw error;
    }
    return socket;
  };

  const agentForOrigin = (): VerifiedListenerAgent => {
    keepAliveAgent ??= new VerifiedListenerAgent(options.origin, openVerifiedSocket);
    return keepAliveAgent;
  };

  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== options.origin) {
      throw new TypeError("A listener fetch reaches only the origin it was made for.");
    }
    request.signal.throwIfAborted();
    const body = request.body === null ? undefined : Buffer.from(await request.arrayBuffer());
    const isHello = request.method === "GET" && url.pathname === "/api/remote/hello";
    const isEventStream =
      request.headers.get("accept")?.toLowerCase().includes("text/event-stream") === true ||
      url.pathname.endsWith("/stream");
    // Always run a fresh TLS handshake for `/api/remote/hello`, streaming
    // subscriptions, one-shot transports, or while a key transition is staged
    // so rotated server certificates are observed immediately and long-lived
    // streams stay off the idle keep-alive pool.
    const useKeepAlive =
      options.keepAlive === true && !isHello && !isEventStream && trust.staged === undefined;

    let oneShotSocket: TLSSocket | undefined;
    let oneShotTrust = trust;
    if (!useKeepAlive) {
      const previous = trust;
      const connection = await connectListenerOver({ ...options, trust: previous }, network);
      if (connection.status === "refused") throw new ListenerTrustRefused(connection.reason);
      if (connection.status === "failed") {
        throw new ListenerUnreachable(
          connection.reason === "handshake-failed" ? "certificate" : (connection.stage ?? "reach"),
        );
      }
      oneShotSocket = connection.socket;
      oneShotTrust = connection.trust;
      if (request.signal.aborted) {
        oneShotSocket.destroy();
        throw request.signal.reason;
      }
      try {
        await remember(previous, connection.trust);
      } catch (error) {
        oneShotSocket.destroy();
        throw error;
      }
      if (request.signal.aborted) {
        oneShotSocket.destroy();
        throw request.signal.reason;
      }
    }

    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => {
      headers[name] = value;
    });
    headers.host = url.host;
    headers.connection = useKeepAlive ? "keep-alive" : "close";
    if (body !== undefined) headers["content-length"] = String(body.byteLength);
    return await new Promise<Response>((resolve, reject) => {
      const abort = (): void => {
        outgoing.destroy();
        reject(request.signal.reason);
      };
      const outgoing = httpRequest(
        oneShotSocket === undefined
          ? {
              // Every pooled socket is produced by `VerifiedListenerAgent`
              // after address and certificate trust judgement; no default
              // Node agent may dial on its own.
              agent: agentForOrigin(),
              method: request.method,
              path: `${url.pathname}${url.search}`,
              headers,
            }
          : {
              // The judged socket carries the request; no agent may dial another.
              createConnection: () => oneShotSocket,
              method: request.method,
              path: `${url.pathname}${url.search}`,
              headers,
            },
        (incoming) => {
          request.signal.removeEventListener("abort", abort);
          void (async () => {
            const response = responseOf(incoming);
            if (isHello) {
              const next = await listenerTrustAfterResponse({
                header: response.headers.get(LISTENER_KEY_TRANSITION_HEADER),
                origin: options.pairedOrigin ?? options.origin,
                ...(options.hostId === undefined ? {} : { hostId: options.hostId }),
                trust: oneShotTrust,
                now: (options.now ?? Date.now)(),
              });
              await remember(oneShotTrust, next);
            }
            resolve(response);
          })().catch(() => {
            incoming.destroy();
            reject(new TypeError("The listener sent a response Octant cannot read."));
          });
        },
      );
      outgoing.once("error", (error: unknown) => {
        request.signal.removeEventListener("abort", abort);
        oneShotSocket?.destroy();
        if (
          error instanceof ListenerTrustRefused ||
          error instanceof ListenerUnreachable ||
          (typeof error === "object" && error !== null && directErrors.has(error))
        ) {
          reject(error);
          return;
        }
        reject(new TypeError("The listener connection failed."));
      });
      request.signal.addEventListener("abort", abort, { once: true });
      outgoing.end(body);
    });
  };
}

function responseOf(incoming: IncomingMessage): Response {
  const status = incoming.statusCode ?? 0;
  const headers = new Headers();
  for (let index = 0; index + 1 < incoming.rawHeaders.length; index += 2) {
    const name = incoming.rawHeaders[index];
    const value = incoming.rawHeaders[index + 1];
    if (name !== undefined && value !== undefined) headers.append(name, value);
  }
  if (BODYLESS_STATUSES.has(status)) {
    incoming.resume();
    return new Response(null, { status, headers });
  }
  // Read on demand, so a slow reader holds the socket back. A stream made by
  // hand rather than `Readable.toWeb` has one type under both Node's and
  // Bun's typings.
  const chunks = incoming[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done === true) controller.close();
      else controller.enqueue(next.value as Buffer);
    },
    cancel() {
      incoming.destroy();
    },
  });
  return new Response(body, { status, headers });
}

async function connectListenerOver(
  options: ListenerConnectionOptions,
  network: ListenerNetwork,
): Promise<ListenerConnection> {
  const dialled = await dialListener(options.origin, network);
  if (dialled.status !== "dialled") return dialled;
  return secureListenerSocket({
    socket: dialled.socket,
    hostname: dialled.hostname,
    trust: options.trust,
    now: options.now ?? Date.now,
    handshakeTimeoutMs: network.handshakeTimeoutMs,
    ...(network.platformRoots === undefined ? {} : { platformRoots: network.platformRoots }),
  });
}

async function readServedListenerPinOver(
  origin: string,
  network: ListenerNetwork,
): Promise<ServedListenerPin> {
  const dialled = await dialListener(origin, network);
  if (dialled.status === "refused") return dialled;
  if (dialled.status === "failed") return { status: "failed" };
  const read = await handshakeListener<ServedListenerPin>(
    {
      socket: dialled.socket,
      hostname: dialled.hostname,
      handshakeTimeoutMs: network.handshakeTimeoutMs,
    },
    (tlsSocket) => {
      const pin = servedPin(tlsSocket.getPeerX509Certificate());
      tlsSocket.destroy();
      return pin === undefined ? { status: "failed" } : { status: "served", pin };
    },
  );
  return read.status === "failed" ? { status: "failed" } : read;
}

/** Opens TCP to a listener origin once its address passed the rule, and judges the peer it reached. */
async function dialListener(
  origin: string,
  network: ListenerNetwork,
): Promise<
  | { readonly status: "dialled"; readonly socket: Socket; readonly hostname: string }
  | Exclude<ListenerConnection, { readonly status: "connected" }>
> {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin) {
    throw new Error("A listener origin must be exactly an HTTPS origin.");
  }
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  const port = url.port === "" ? 443 : Number(url.port);
  let addresses: ReadonlyArray<string>;
  try {
    addresses = isIP(hostname) === 0 ? await network.resolve(hostname) : [hostname];
  } catch {
    return { status: "failed", reason: "unreachable", stage: "address" };
  }
  const resolved = judgeListenerAddresses(addresses);
  if (resolved.status === "refused") return resolved;
  // The judged address is dialled, never the name, so a second lookup cannot
  // answer differently.
  let socket: Socket;
  try {
    socket = await network.dial(resolved.address, port);
  } catch {
    return { status: "failed", reason: "unreachable", stage: "reach" };
  }
  const peer = judgeListenerAddresses([socket.remoteAddress]);
  if (peer.status === "refused") {
    socket.destroy();
    return peer;
  }
  return { status: "dialled", socket, hostname };
}

/**
 * Runs the TLS handshake over a connected socket whose peer was already
 * judged, and hands the socket over only when the served certificate passes
 * the origin's trust.
 */
function secureListenerSocket(input: {
  readonly socket: Duplex;
  readonly hostname: string;
  readonly trust: ListenerOriginTrust;
  readonly now: () => number;
  readonly handshakeTimeoutMs: number;
  readonly platformRoots?: ReadonlyArray<string>;
}): Promise<ListenerConnection> {
  return handshakeListener<ListenerConnection>(
    {
      socket: input.socket,
      hostname: input.hostname,
      handshakeTimeoutMs: input.handshakeTimeoutMs,
      // Platform trust checks the certificate against the name, so SNI goes
      // with a name. A pinned origin asks for the listener's own certificate,
      // which a listener that also holds one for its tailnet name serves only
      // to a client sending no name. Node refuses an IP address as a server name.
      ...(input.trust.current.kind === "platform" && isIP(input.hostname) === 0
        ? { servername: input.hostname }
        : {}),
      ...(input.platformRoots === undefined ? {} : { platformRoots: input.platformRoots }),
    },
    (tlsSocket) => {
      // Read once: Node hands out the peer certificate only on the first call.
      const certificate = tlsSocket.getPeerX509Certificate();
      const judgement = judgeListenerCertificate({
        trust: input.trust,
        servedPin: servedPin(certificate),
        platformTrusted: platformTrusted(tlsSocket.authorized, certificate, input.hostname),
        now: input.now(),
      });
      if (judgement.status === "refused") {
        tlsSocket.destroy();
        return judgement;
      }
      return { status: "connected", socket: tlsSocket, trust: judgement.trust };
    },
  );
}

/**
 * Finishes one TLS handshake and hands the socket to `judge` in the same turn,
 * before anything is written to it. `judge` reads the served certificate and
 * destroys the socket unless it accepts; one that throws never accepts.
 */
function handshakeListener<Judged>(
  input: {
    readonly socket: Duplex;
    readonly hostname: string;
    readonly servername?: string;
    readonly handshakeTimeoutMs: number;
    readonly platformRoots?: ReadonlyArray<string>;
  },
  judge: (tlsSocket: TLSSocket) => Judged,
): Promise<Judged | { readonly status: "failed"; readonly reason: "handshake-failed" }> {
  return new Promise((resolve) => {
    const tlsSocket = connectTls({
      socket: input.socket,
      host: input.hostname,
      ...(input.servername === undefined ? {} : { servername: input.servername }),
      // TLS 1.2 renegotiation would present a second certificate after the
      // one judged below; TLS 1.3 has no renegotiation, and the listener
      // speaks it.
      minVersion: "TLSv1.3",
      ecdhCurve: OCTANT_TLS_KEY_EXCHANGE_GROUPS,
      // Node does not refuse the handshake itself: a pinned origin replaces
      // chain validation with the pin, so `judge` decides, and nothing is
      // written to the socket until it accepts. Platform validation
      // still runs and reports through `authorized`, which only a platform
      // trust reads.
      rejectUnauthorized: false,
      ...(input.platformRoots === undefined ? {} : { ca: [...input.platformRoots] }),
    });
    const fail = (): void => {
      clearTimeout(timer);
      tlsSocket.off("secureConnect", finish);
      tlsSocket.destroy();
      resolve({ status: "failed", reason: "handshake-failed" });
    };
    const finish = (): void => {
      clearTimeout(timer);
      tlsSocket.off("error", fail);
      try {
        resolve(judge(tlsSocket));
      } catch {
        // A certificate or clock the client cannot read never accepts.
        tlsSocket.destroy();
        resolve({ status: "failed", reason: "handshake-failed" });
      }
    };
    const timer = setTimeout(fail, input.handshakeTimeoutMs);
    tlsSocket.once("error", fail);
    tlsSocket.once("secureConnect", finish);
  });
}

/**
 * Platform validation, with the server identity checked here as well: Bun
 * reported `authorized` for a preconnected socket whose certificate named
 * another host when the origin was an IP address, which carries no SNI.
 */
function platformTrusted(
  authorized: boolean,
  certificate: X509Certificate | undefined,
  hostname: string,
): boolean {
  if (!authorized || certificate === undefined) return false;
  return (
    (isIP(hostname) === 0 ? certificate.checkHost(hostname) : certificate.checkIP(hostname)) !==
    undefined
  );
}

function servedPin(certificate: X509Certificate | undefined): string | undefined {
  if (certificate === undefined) return undefined;
  const spki = certificate.publicKey.export({ type: "spki", format: "der" });
  return listenerPinFromSha256(createHash("sha256").update(spki).digest());
}

async function resolveAll(hostname: string): Promise<ReadonlyArray<string>> {
  const answers = await lookup(hostname, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
}

function dialTcp(address: string, port: number, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host: address, port });
    // Away from the private network a private address often drops the
    // connection attempt instead of refusing it, and the system's own limit
    // runs past a minute; the handshake's limit bounds the dial as well.
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("The listener did not answer."));
    }, timeoutMs);
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.removeAllListeners("error");
      resolve(socket);
    });
  });
}

export type { ListenerFetch } from "./pinnedListenerExchange";
export type { ListenerRelayRoute, RelayRoute } from "./relayTunnel";

/** The most a relay's unread answer may hold in this client before the tunnel ends. */
const RELAY_RECEIVE_BUFFER_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Opens a relay through the hub and hands back its bytes as a stream, once the
 * hub admitted the device key. Nothing of the request is sent before the TLS
 * inside it passed the origin's stored trust, so the hub carries only
 * ciphertext.
 */
async function openRelayStream(route: RelayRoute): Promise<Duplex | undefined> {
  let tunnel: RelayTunnel | undefined;
  const stream = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      tunnel?.send(Uint8Array.from(chunk));
      callback();
    },
    final(callback) {
      tunnel?.close();
      callback();
    },
    destroy(error, callback) {
      tunnel?.close();
      callback(error);
    },
  });
  tunnel = await openRelayTunnel(route, {
    data: (bytes) => {
      // The WebSocket cannot be paused, so a reader that falls behind would
      // let the stream's buffer grow without end; past a bound the tunnel
      // ends instead, and the caller sees a failed request.
      if (stream.readableLength + bytes.byteLength > RELAY_RECEIVE_BUFFER_MAX_BYTES) {
        stream.destroy(new Error("The relay sent more than this client could hold."));
        return;
      }
      stream.push(Buffer.from(bytes));
    },
    end: () => stream.push(null),
  });
  if (tunnel === undefined) {
    stream.destroy();
    return undefined;
  }
  return stream;
}

/** Runs the TLS of one relayed connection here, held to the pins it is given, over the relay's bytes. */
function relayedExchangePort(route: RelayRoute, hostname: string): PinnedListenerExchangePort {
  return {
    resolve: async () => {
      throw new TypeError("A relayed exchange resolves nothing.");
    },
    open: async ({ pins, request, signal }) => {
      // Given up on, it is not unreachable: nobody waits for another way in.
      const givenUp = { status: "failed", reason: "connection-failed" } as const;
      const stream = await openRelayStream(route);
      if (signal?.aborted === true) {
        stream?.destroy();
        return givenUp;
      }
      if (stream === undefined) return { status: "failed", reason: "unreachable" };
      let aborted = false;
      const abort = (): void => {
        aborted = true;
        stream.destroy();
      };
      signal?.addEventListener("abort", abort, { once: true });
      const opening = await handshakeListener<PinnedListenerExchangeOpening>(
        {
          socket: stream,
          hostname,
          handshakeTimeoutMs: SYSTEM_NETWORK.handshakeTimeoutMs,
        },
        (tlsSocket) => {
          const pin = servedPin(tlsSocket.getPeerX509Certificate());
          if (pin === undefined || !pins.includes(pin)) {
            tlsSocket.destroy();
            return { status: "refused", servedPin: pin };
          }
          return openedOver(tlsSocket, pin, request);
        },
      );
      signal?.removeEventListener("abort", abort);
      return aborted ? givenUp : opening;
    },
  };
}

function openedOver(
  socket: TLSSocket,
  pin: string,
  request: Uint8Array,
): PinnedListenerExchangeOpening {
  // A read reports how the connection ended; between reads nobody listens.
  socket.on("error", () => undefined);
  const chunks = socket[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const write = (bytes: Uint8Array): void => {
    if (bytes.byteLength > 0 && socket.writable) socket.write(bytes);
  };
  write(request);
  return {
    status: "opened",
    servedPin: pin,
    read: async () => {
      try {
        const next = await chunks.next();
        return next.done === true ? { status: "end" } : { status: "data", chunk: next.value };
      } catch {
        return { status: "failed" };
      }
    },
    write,
    close: () => void socket.destroy(),
  };
}

/**
 * A `fetch` to a paired host's listener origin that travels through a relay
 * instead of the private network, by the phone's own rules: the TLS inside is
 * held to the origin's stored pin before any request byte is sent, and with
 * `kept` a connection carries one request after another. The host serves no
 * WebSocket through the relay.
 *
 * A signal ends the request until its answer starts, as `createListenerFetch`
 * has it on the private network: a caller's time limit is on the answer, and
 * a live picture goes on past it. Cancelling the body ends what follows.
 */
export function createRelayedListenerFetch(
  options: Pick<
    ListenerConnectionOptions,
    "origin" | "trust" | "now" | "hostId" | "onTrust" | "pairedOrigin"
  > & {
    readonly relay: RelayRoute;
    readonly kept?: KeptListenerConnections<ExchangeConnection>;
  },
): ListenerFetch {
  const { relay, ...rest } = options;
  const hostname = new URL(options.origin).hostname.replace(/^\[(.*)\]$/, "$1");
  const exchange = createExchangeListenerFetch({
    ...rest,
    throughRelay: true,
    port: relayedExchangePort(relay, hostname),
  });
  return async (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (signal === undefined || signal === null) return exchange(input, init);
    signal.throwIfAborted();
    const answering = new AbortController();
    const abort = (): void => answering.abort(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    try {
      return await exchange(input, { ...init, signal: answering.signal });
    } finally {
      signal.removeEventListener("abort", abort);
    }
  };
}

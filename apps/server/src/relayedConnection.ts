// One connection a paired device made through a device relay: a hub's public
// entrance (decision H36) or the person's Octant Connect. The bytes are the
// device's own TLS to this listener, so they are opened here with the
// listener's own certificate, never by the relay, and each request then goes
// through the same remote boundary as one that arrived on the private address.
// Pairing, listener administration and device changes are refused before any
// route runs: a device pairs on the private network or by QR, never from the
// internet.

import {
  createServer as createHttpServer,
  STATUS_CODES,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { Duplex } from "node:stream";
import { TLSSocket } from "node:tls";
import {
  OCTANT_TLS_KEY_EXCHANGE_GROUPS,
  RELAYED_ADMIN_REFUSED,
  RELAYED_PACKING_HEADER,
} from "@octant/contracts";
import { mayPack, packAnswer, type RelayedBody } from "./relayedPacking";
import type { RequestTransportFacts } from "./server";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  WebSocketEndpoint,
  isWebSocketKey,
  takeWebSocketUpgrade,
  webSocketAcceptFor,
  type WebSocketPeer,
  type WebSocketPeerEvents,
  type WebSocketTransportStream,
} from "./webSocketRelay";

/** Paths a relayed connection never reaches, whatever the method. */
const REFUSED_PREFIXES = [
  "/api/remote/pairing",
  "/api/remote/pairing-requests",
  "/api/remote/pairing-tickets",
  "/api/hub",
  "/api/desktop",
  // Where the hub's relay is: a device learns it at home, never through the relay.
  "/api/remote/relay-address",
] as const;
/** Paths a relayed connection may read but never change. */
const READ_ONLY_PREFIXES = ["/api/remote/devices", "/api/remote/access-pause"] as const;

function underPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

/**
 * Whether a relayed request is refused before routing: pairing, the hub's
 * member routes, the host's own administration, and any change to the device
 * inventory or the pause. Reading the device list stays open, as for a device
 * on the private network.
 */
export function relayedRequestRefused(method: string, path: string): boolean {
  // The check runs on the raw target, which is then resolved into the URL the
  // routes see; a dot segment (plain or percent-encoded), a backslash, or an
  // absolute-form target would resolve to a different path than the one
  // checked, so none is served at all.
  if (!path.startsWith("/") || path.startsWith("//") || /\\|%2e|%5c/i.test(path)) return true;
  const bare = path.split("?")[0] ?? path;
  if (bare.split("/").some((segment) => segment === "." || segment === "..")) return true;
  if (REFUSED_PREFIXES.some((prefix) => underPrefix(bare, prefix))) return true;
  const reads = method === "GET" || method === "HEAD";
  return !reads && READ_ONLY_PREFIXES.some((prefix) => underPrefix(bare, prefix));
}

/**
 * A stream over one WebSocket: binary messages in are bytes read, bytes
 * written go out as binary messages. Either end closing ends the other.
 */
export function webSocketByteStream(peer: WebSocketPeer): {
  readonly stream: Duplex;
  readonly events: WebSocketPeerEvents;
} {
  let closed = false;
  const stream = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      if (!closed) peer.send({ text: false, data: chunk });
      callback();
    },
    final(callback) {
      if (!closed) {
        closed = true;
        peer.close(1000, "");
      }
      callback();
    },
    destroy(error, callback) {
      if (!closed) {
        closed = true;
        peer.close(1000, "");
      }
      callback(error);
    },
  });
  return {
    stream,
    events: {
      message: (message) => {
        if (!message.text) stream.push(Buffer.from(message.data));
      },
      closed: () => {
        closed = true;
        stream.push(null);
        stream.destroy();
      },
    },
  };
}

export interface RelayedConnectionOptions {
  readonly socket: Duplex;
  readonly tls: { readonly cert: string | Buffer; readonly key: string | Buffer };
  /** The listener's own origin; every relayed request is read as addressed to it. */
  readonly origin: string;
  readonly fetch: (request: Request, facts?: RequestTransportFacts) => Promise<Response>;
  readonly facts: RequestTransportFacts;
  readonly maxBodyBytes: number;
  /** Only tests shorten this. */
  readonly idleMs?: number;
}

/**
 * How long a relayed connection may wait for its next request. Opening one
 * costs a device several round trips, so it keeps a few and is told this.
 */
const RELAYED_IDLE_MS = 2 * 60_000;

const refusal = (status: number, kind: string): Response =>
  Response.json({ status: "refused", kind }, { status, headers: { "cache-control": "no-store" } });

async function readBody(incoming: IncomingMessage, max: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of incoming) {
    total += (chunk as Buffer).byteLength;
    if (total > max) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function resolveTarget(path: string, origin: string): URL | undefined {
  try {
    const url = new URL(path, origin);
    return url.origin === new URL(origin).origin ? url : undefined;
  } catch {
    return undefined;
  }
}

async function answer(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  options: RelayedConnectionOptions,
  isDraining: () => boolean,
): Promise<void> {
  const method = incoming.method ?? "GET";
  const path = incoming.url ?? "/";
  let response: Response;
  let bodyLeft = false;
  // Only a target that passed the raw check is resolved; the resolved path is
  // checked again, and it is the one the routes see.
  const url = relayedRequestRefused(method, path) ? undefined : resolveTarget(path, options.origin);
  if (url === undefined || relayedRequestRefused(method, `${url.pathname}${url.search}`)) {
    incoming.resume();
    response = refusal(403, RELAYED_ADMIN_REFUSED);
  } else {
    const body = await readBody(incoming, options.maxBodyBytes);
    if (body === undefined) {
      // The rest of it is never read, so no other request can follow it.
      bodyLeft = true;
      response = refusal(413, "too-large");
    } else {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
      }
      // Between the device and this connection, and no route's business.
      headers.delete(RELAYED_PACKING_HEADER);
      const controller = new AbortController();
      outgoing.once("close", () => controller.abort());
      response = await options.fetch(
        new Request(url, {
          method,
          headers,
          signal: controller.signal,
          ...(method === "GET" || method === "HEAD" || body.byteLength === 0
            ? {}
            : { body: Uint8Array.from(body) }),
        }),
        options.facts,
      );
    }
  }
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });
  // Each cookie is its own header line; joined with commas they would break.
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  const start = () => {
    if (bodyLeft || isDraining()) headers.connection = "close";
    outgoing.writeHead(response.status, headers);
  };
  if (response.body === null || method === "HEAD") {
    start();
    await response.body?.cancel().catch(() => undefined);
    outgoing.end();
    return;
  }
  const packs = mayPack(
    { method, path, accepts: incoming.headers[RELAYED_PACKING_HEADER] },
    response,
  );
  const reader = response.body.getReader();
  // A device that goes away mid-answer never drains its side again: its close
  // wakes a write waiting on drain and cancels the response, so neither the
  // reader nor what the route holds for it is left waiting.
  let gone = false;
  outgoing.once("close", () => {
    gone = true;
    void reader.cancel().catch(() => undefined);
  });
  // One wait per full buffer, and both of its listeners leave with it, so a
  // long stream gathers no callbacks.
  const drainedOrGone = () =>
    new Promise<void>((done) => {
      const finish = () => {
        outgoing.off("drain", finish);
        outgoing.off("close", finish);
        done();
      };
      outgoing.on("drain", finish);
      outgoing.on("close", finish);
    });
  let ready: RelayedBody = { headers: {}, parts: [], more: true };
  if (packs) {
    ready = await packAnswer(reader);
    Object.assign(headers, ready.headers);
  }
  start();
  try {
    for (const part of ready.parts) {
      if (gone) break;
      if (!outgoing.write(part) && !gone) await drainedOrGone();
    }
    while (ready.more && !gone) {
      const next = await reader.read();
      if (next.done) break;
      if (!outgoing.write(next.value) && !gone) await drainedOrGone();
    }
  } catch {
    // It broke off with the head already out. Ended properly it would read as
    // whole, and short of its promised length it would leave the device waiting.
    options.socket.destroy();
  } finally {
    if (gone) await reader.cancel().catch(() => undefined);
    outgoing.end();
  }
}

/** Largest number of concurrent upgraded WebSockets inside a single relayed connection. */
const MAX_RELAYED_WEBSOCKETS = 16;

function safeMethodDeclaresBody(incoming: IncomingMessage): boolean {
  const method = incoming.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") return false;
  const contentLength = incoming.headers["content-length"];
  const hasPositiveContentLength =
    contentLength !== undefined && /^\d+$/.test(contentLength) && BigInt(contentLength) > 0n;
  return hasPositiveContentLength || Boolean(incoming.headers["transfer-encoding"]);
}

function incomingHeaders(incoming: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    }
  }
  return headers;
}

async function writeRawUpgradeResponse(
  socket: Duplex,
  response: Response,
  method: string,
): Promise<void> {
  if (socket.destroyed) {
    await response.body?.cancel().catch(() => undefined);
    return;
  }
  const lines = [`HTTP/1.1 ${response.status} ${STATUS_CODES[response.status] ?? ""}`];
  response.headers.forEach((value, name) => {
    if (name === "content-length" || name === "transfer-encoding" || name === "connection") return;
    lines.push(`${name}: ${value}`);
  });
  for (const cookie of response.headers.getSetCookie()) {
    lines.push(`set-cookie: ${cookie}`);
  }
  lines.push("connection: close");
  socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  if (method === "HEAD" || response.body === null) {
    await response.body?.cancel().catch(() => undefined);
    socket.end();
    return;
  }
  const reader = response.body.getReader();
  const onClose = () => void reader.cancel().catch(() => undefined);
  socket.once("close", onClose);
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done || socket.destroyed) break;
      if (!socket.write(next.value)) {
        await new Promise<void>((resolve) => {
          const done = () => {
            socket.off("drain", done);
            socket.off("close", done);
            resolve();
          };
          socket.on("drain", done);
          socket.on("close", done);
        });
      }
    }
  } catch {
    // The peer closed mid-response; close the inner socket.
  } finally {
    socket.off("close", onClose);
    socket.end();
  }
}

function asWebSocketTransportStream(socket: Duplex): WebSocketTransportStream | undefined {
  const candidate = socket as Duplex & Partial<WebSocketTransportStream>;
  if (typeof candidate.setTimeout !== "function" || typeof candidate.setNoDelay !== "function") {
    return undefined;
  }
  return candidate as WebSocketTransportStream;
}

interface ActiveRelayedWebSocket {
  readonly closeFromOuter: () => void;
}

async function answerUpgrade(
  incoming: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options: RelayedConnectionOptions,
  activeWebSockets: Set<ActiveRelayedWebSocket>,
  outerAbort: AbortController,
): Promise<void> {
  socket.on("error", () => undefined);
  const method = incoming.method ?? "GET";
  const path = incoming.url ?? "/";
  if (method !== "GET") {
    await writeRawUpgradeResponse(
      socket,
      new Response("Upgrade needs a GET", { status: 400 }),
      method,
    );
    return;
  }
  if (safeMethodDeclaresBody(incoming)) {
    await writeRawUpgradeResponse(socket, refusal(413, "too-large"), method);
    return;
  }
  const url = relayedRequestRefused(method, path) ? undefined : resolveTarget(path, options.origin);
  if (url === undefined || relayedRequestRefused(method, `${url.pathname}${url.search}`)) {
    await writeRawUpgradeResponse(socket, refusal(403, RELAYED_ADMIN_REFUSED), method);
    return;
  }
  if (outerAbort.signal.aborted || activeWebSockets.size >= MAX_RELAYED_WEBSOCKETS) {
    await writeRawUpgradeResponse(socket, refusal(503, "busy"), method);
    return;
  }
  socket.pause();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  socket.once("close", onAbort);
  outerAbort.signal.addEventListener("abort", onAbort, { once: true });
  let response: Response;
  try {
    response = await options.fetch(
      new Request(url, {
        method,
        headers: incomingHeaders(incoming),
        signal: controller.signal,
      }),
      options.facts,
    );
  } finally {
    socket.off("close", onAbort);
    outerAbort.signal.removeEventListener("abort", onAbort);
  }
  const acceptance = takeWebSocketUpgrade(response);
  if (acceptance === undefined) {
    await writeRawUpgradeResponse(socket, response, method);
    return;
  }
  const key = incoming.headers["sec-websocket-key"];
  const transport = asWebSocketTransportStream(socket);
  if (outerAbort.signal.aborted || activeWebSockets.size >= MAX_RELAYED_WEBSOCKETS) {
    acceptance.cancel();
    await writeRawUpgradeResponse(socket, refusal(503, "busy"), method);
    return;
  }
  if (
    socket.destroyed ||
    transport === undefined ||
    incoming.headers.upgrade?.toLowerCase() !== "websocket" ||
    !isWebSocketKey(key) ||
    incoming.headers["sec-websocket-version"] !== "13"
  ) {
    acceptance.cancel();
    await writeRawUpgradeResponse(
      socket,
      new Response("Bad WebSocket handshake", { status: 400 }),
      method,
    );
    return;
  }
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${webSocketAcceptFor(key)}`,
    ...(acceptance.protocol === undefined
      ? []
      : [`Sec-WebSocket-Protocol: ${acceptance.protocol}`]),
  ];
  socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  const client = new WebSocketEndpoint(transport, "server", WEBSOCKET_RELAY_MAX_MESSAGE_BYTES);
  const events = acceptance.open(client);
  let closed = false;
  const finish = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    activeWebSockets.delete(entry);
    events.closed(code, reason);
  };
  const entry: ActiveRelayedWebSocket = {
    closeFromOuter: () => {
      client.close(1001, "relay closed");
      finish(1001, "relay closed");
    },
  };
  activeWebSockets.add(entry);
  client.start(
    {
      message: (message) => events.message(message),
      closed: (code, reason) => finish(code, reason),
    },
    head,
  );
}

const relayedDrainControllers = new WeakMap<Duplex, () => void>();

/**
 * Drains one relayed connection after any in-flight HTTP response finishes
 * writing (such as a device key-rotation receipt), refuses any further
 * requests or upgrades on it, and closes already-open WebSockets at once.
 * Returns `false` when `socket` is not backed by `serveRelayedConnection`.
 */
export function drainRelayedConnection(socket: Duplex): boolean {
  const drain = relayedDrainControllers.get(socket);
  if (drain === undefined) return false;
  drain();
  return true;
}

/**
 * How long a connection waits before it may have to make room. A request that
 * crosses the closing is lost, and a device sends one without asking first for
 * as long as `KEPT_SURE_MS` after it last heard something. This is longer than
 * that by the time the two are under way.
 */
export const RELAYED_ROOM_AFTER_MS = 5_000;
/** How often a connection is looked at until it is open, or until its answer is out. */
const RELAYED_LOOK_MS = 100;

/**
 * The relayed connections that share one limit. Once more than `most` are open,
 * those that only wait for a request end, the longest waiting first, so what
 * one device keeps never takes the place another needs. One that was opened
 * ahead of its first request waits from when the device proved the computer's
 * key. One that answers stays, and so does one that is still being opened.
 */
export class RelayedConnectionRoom {
  readonly #most: number;
  readonly #afterMs: number;
  /** Since when each has waited for another request; undefined while it does not. */
  readonly #open = new Map<Duplex, number | undefined>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(most: number, afterMs = RELAYED_ROOM_AFTER_MS) {
    this.#most = most;
    this.#afterMs = afterMs;
  }

  add(socket: Duplex): void {
    this.#open.set(socket, undefined);
    relayedRooms.set(socket, this);
    socket.once("close", () => this.#open.delete(socket));
    this.#makeRoomSoon();
  }

  /** The connection is open or answered, and waits for a request. */
  waits(socket: Duplex): void {
    if (!this.#open.has(socket)) return;
    this.#open.set(socket, Date.now());
    this.#makeRoomSoon();
  }

  asked(socket: Duplex): void {
    if (this.#open.has(socket)) this.#open.set(socket, undefined);
  }

  #makeRoomSoon(): void {
    if (this.#timer !== undefined || this.#open.size <= this.#most) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#makeRoom();
    }, this.#afterMs);
    this.#timer.unref?.();
  }

  #makeRoom(): void {
    const waiting = Array.from(this.#open)
      .flatMap(([socket, since]) => (since === undefined ? [] : [{ socket, since }]))
      .sort((left, right) => left.since - right.since);
    const until = Date.now() - this.#afterMs;
    for (const { socket, since } of waiting) {
      if (this.#open.size <= this.#most) return;
      if (since > until) return this.#makeRoomSoon();
      this.#open.delete(socket);
      socket.destroy();
    }
  }
}

const relayedRooms = new WeakMap<Duplex, RelayedConnectionRoom>();

const RELAY_DRAIN_DEADLINE_MS = 2_000;
const RELAY_POST_FINISH_DESTROY_MS = 250;

/**
 * Serves HTTPS and upgraded WebSockets on one relayed byte stream until it
 * ends. Every request and upgrade passes through the same refusal and remote
 * boundary checks as the private listener, and closing the outer relay tunnel
 * tears down every inner WebSocket immediately.
 */
export function serveRelayedConnection(options: RelayedConnectionOptions): Server {
  const activeWebSockets = new Set<ActiveRelayedWebSocket>();
  const outerAbort = new AbortController();
  let draining = false;
  let inFlightResponses = 0;
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  const idleMs = options.idleMs ?? RELAYED_IDLE_MS;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let outTimer: ReturnType<typeof setTimeout> | undefined;
  const room = relayedRooms.get(options.socket);
  // Counted here, because Bun ends no connection that waits, whatever its
  // server is told, and neither runtime ends one that never asked anything.
  const waitForRequest = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => options.socket.destroy(), idleMs);
    idleTimer.unref?.();
  };
  const stopWaiting = () => {
    clearTimeout(idleTimer);
    clearTimeout(outTimer);
    room?.asked(options.socket);
  };
  // Bun says an answer is finished while the device still takes it in, and
  // ending the connection then would cut the rest off. So it waits for a
  // request only once the last of it is out. One whose device is gone ends
  // with the relay's stream.
  const waitOnceOut = () => {
    if (options.socket.destroyed) return;
    if (secured.writableLength + options.socket.writableLength > 0) {
      outTimer = setTimeout(waitOnceOut, RELAYED_LOOK_MS);
      outTimer.unref?.();
      return;
    }
    room?.waits(options.socket);
    waitForRequest();
  };
  // One that a device opened ahead has its place only while nobody else needs
  // it. When the handshake is through, Node says so, and Bun only takes back
  // that it is under way, so it is looked at.
  let handshakeSaidDone = false;
  const waitOnceOpen = () => {
    if (options.socket.destroyed) return;
    const { secureConnecting } = secured as { readonly secureConnecting?: boolean };
    if (!handshakeSaidDone && secureConnecting !== false) {
      outTimer = setTimeout(waitOnceOpen, RELAYED_LOOK_MS);
      outTimer.unref?.();
      return;
    }
    room?.waits(options.socket);
  };
  const finishDrainSoon = () => {
    if (options.socket.destroyed) return;
    options.socket.end();
    if (drainTimer !== undefined) clearTimeout(drainTimer);
    drainTimer = setTimeout(() => {
      if (!options.socket.destroyed) options.socket.destroy();
    }, RELAY_POST_FINISH_DESTROY_MS);
    drainTimer.unref?.();
  };
  const startDrain = () => {
    if (draining) return;
    draining = true;
    for (const entry of Array.from(activeWebSockets)) entry.closeFromOuter();
    activeWebSockets.clear();
    if (inFlightResponses === 0) {
      if (!options.socket.destroyed) options.socket.destroy();
      return;
    }
    drainTimer = setTimeout(() => {
      if (!options.socket.destroyed) options.socket.destroy();
    }, RELAY_DRAIN_DEADLINE_MS);
    drainTimer.unref?.();
  };
  relayedDrainControllers.set(options.socket, startDrain);
  // The TLS is opened here and not by an HTTPS server, because Bun, which
  // headless hosts run on, reads a stream handed to its HTTPS server as plain
  // HTTP and refuses the device's handshake.
  const secured = new TLSSocket(options.socket, {
    isServer: true,
    cert: options.tls.cert,
    key: options.tls.key,
    minVersion: "TLSv1.3",
    ecdhCurve: OCTANT_TLS_KEY_EXCHANGE_GROUPS,
  });
  const server = createHttpServer((incoming, outgoing) => {
    if (draining) {
      incoming.resume();
      if (!outgoing.headersSent) outgoing.writeHead(503, { connection: "close" });
      outgoing.end();
      if (!options.socket.destroyed) options.socket.destroy();
      return;
    }
    inFlightResponses += 1;
    stopWaiting();
    let accounted = false;
    const done = () => {
      if (accounted) return;
      accounted = true;
      inFlightResponses = Math.max(0, inFlightResponses - 1);
      if (inFlightResponses > 0 || options.socket.destroyed) return;
      if (draining) {
        setImmediate(finishDrainSoon);
        return;
      }
      waitOnceOut();
    };
    outgoing.once("finish", done);
    outgoing.once("close", done);
    void answer(incoming, outgoing, options, () => draining).catch(() => {
      if (!outgoing.headersSent) outgoing.writeHead(500, { connection: "close" });
      outgoing.end();
      done();
    });
  });
  // Told to the device with each answer, so it lets go first.
  server.keepAliveTimeout = idleMs;
  server.on("upgrade", (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
    stopWaiting();
    if (draining) {
      socket.destroy();
      return;
    }
    void answerUpgrade(incoming, socket, head, options, activeWebSockets, outerAbort).catch(() => {
      socket.destroy();
    });
  });
  secured.on("error", () => options.socket.destroy());
  options.socket.on("error", () => undefined);
  options.socket.once("close", () => {
    relayedDrainControllers.delete(options.socket);
    stopWaiting();
    if (drainTimer !== undefined) {
      clearTimeout(drainTimer);
      drainTimer = undefined;
    }
    outerAbort.abort();
    for (const entry of Array.from(activeWebSockets)) entry.closeFromOuter();
    activeWebSockets.clear();
    server.close();
  });
  waitForRequest();
  if (room !== undefined) {
    secured.once("secure", () => {
      handshakeSaidDone = true;
    });
    waitOnceOpen();
  }
  server.emit("connection", secured);
  return server;
}

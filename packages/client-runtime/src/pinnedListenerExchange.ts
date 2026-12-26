// A pinned listener `fetch` for a platform whose TLS layer is a native
// module rather than a socket this package can drive: the phone. The module
// does one thing, an exchange: dial a judged address, run a TLS 1.3
// handshake that it refuses unless the served key's pin is on the list it was
// given, and only then write the request bytes and hand back the reply's
// bytes as they arrive, so an event stream streams.
// Everything that decides what may be sent stays here, in the same trust rule
// the Node transport applies: which pins pass, which address may be dialled,
// and what a refusal is called. HTTP/1.1 framing lives here too, so the
// native code never parses anything the listener sends.

import {
  judgeListenerAddresses,
  judgeListenerCertificate,
  ListenerTrustRefused,
  ListenerUnreachable,
  type ListenerUnreachableStage,
  MAX_STAGED_TRUST_WINDOW_MS,
  type ListenerOriginTrust,
  type ListenerTrust,
} from "./remoteListenerTrust";
import { RELAYED_PACKING_HEADER, RELAYED_PACKING_MAX_BYTES } from "@octant/contracts";
import { LISTENER_KEY_TRANSITION_HEADER } from "@octant/domain";
import { gunzip } from "./gunzip";
import { latin1Bytes, latin1Text } from "./latin1";
import type { KeepableConnection, KeptListenerConnections } from "./keptListenerConnections";
import { listenerTrustAfterResponse } from "./listenerKeyTransition";

export interface PinnedListenerExchangeRequest {
  /** The IP address to dial, already judged private; never a name. */
  readonly address: string;
  readonly port: number;
  /**
   * The server name to send. Always undefined: a pinned exchange asks for the
   * listener's own certificate, which a listener that also holds one for its
   * tailnet name serves only to a client sending no name.
   */
  readonly serverName: undefined;
  /** A served leaf whose SubjectPublicKeyInfo pin is not one of these is refused during the handshake. */
  readonly pins: ReadonlyArray<string>;
  /** The whole HTTP/1.1 request, or zero bytes for a handshake-only trust preflight. */
  readonly request: Uint8Array;
  /** Aborting while the exchange opens stops it before the request is written, if it can. */
  readonly signal: AbortSignal | undefined;
}

/** The next bytes of an opened exchange's reply, in the order the listener sent them. */
export type PinnedListenerExchangeRead =
  | { readonly status: "data"; readonly chunk: Uint8Array }
  /** The listener closed the connection. */
  | { readonly status: "end" }
  | { readonly status: "failed" };

export type PinnedListenerExchangeOpening =
  | {
      readonly status: "opened";
      /** The pin of the leaf the handshake accepted. */
      readonly servedPin: string;
      readonly read: () => Promise<PinnedListenerExchangeRead>;
      /** Writes the next request, after the last one's answer was read whole; absent where a connection takes one. */
      readonly write?: (request: Uint8Array) => void;
      /**
       * Writes bytes on a connection that switched protocols, answering once the
       * connection took them and false when it is gone. Absent where a build's
       * module cannot, which then opens no WebSocket. It is apart from `write`,
       * whose presence says the connection may carry another request.
       */
      readonly send?: (bytes: Uint8Array) => Promise<boolean>;
      /** Closes the connection; a pending read then ends or fails. */
      readonly close: () => void;
    }
  /** The handshake refused the served key; nothing was written. */
  | { readonly status: "refused"; readonly servedPin: string | undefined }
  | {
      readonly status: "failed";
      readonly reason: "unreachable" | "handshake-failed" | "connection-failed";
    };

/** The native side of a pinned listener fetch. */
export interface PinnedListenerExchangePort {
  /** Every address the name resolves to. */
  readonly resolve: (hostname: string) => Promise<ReadonlyArray<string>>;
  /** Connects, passes the handshake only on a pin, writes the request, and opens the reply. */
  readonly open: (request: PinnedListenerExchangeRequest) => Promise<PinnedListenerExchangeOpening>;
}

/**
 * The `fetch` shape a listener connection answers. It is spelled out rather
 * than `typeof globalThis.fetch` because Bun's `fetch` type adds members
 * (`preconnect`) that no listener connection has, and the host and the CLI
 * compile this under Bun's types.
 */
export type ListenerFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const HTTPS_ORIGIN = /^https:\/\/(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/;
const IPV4_LITERAL = /^[0-9]{1,3}(?:\.[0-9]{1,3}){3}$/;
/** The most a reply's status line and headers may hold. */
const MAX_HEAD_BYTES = 64 * 1024;
/**
 * How much of a reply's body is read before anyone asks for it. A short answer
 * nobody reads, as after a sent message, then still comes to its end and frees
 * its connection.
 */
const READ_AHEAD_BYTES = 64 * 1024;
/** How long a kept connection has to answer before a request goes on a new one. */
const KEPT_ANSWER_MS = 1_500;
/** A kept connection is given up this long before the computer would close it, or sooner when it says little. */
const KEPT_MARGIN_MS = 5_000;
/**
 * Connections opened beside a hello through Octant Connect. What an app asks
 * for once it has a session it asks for together, and each would otherwise
 * wait for a connection of its own.
 */
const AHEAD_CONNECTIONS = 2;
/** How long one of those waits to be used. */
const AHEAD_MS = 20_000;
/** Headers the transport writes itself; a caller's value would change the framing. */
const FRAMING_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
  RELAYED_PACKING_HEADER,
]);

/**
 * A `fetch` that reaches one pinned listener origin through a native
 * exchange. A refusal throws `ListenerTrustRefused` before any request byte
 * is written; an unreachable listener or an unreadable reply throws a
 * `TypeError`, as the platform `fetch` does. It refuses a URL on any other
 * origin, never follows a redirect, and never uses the platform `fetch`.
 * Request bodies are text or bytes. With `kept`, a connection whose reply was
 * read to its end carries the next request; without, each carries one.
 */
export function createExchangeListenerFetch(options: {
  readonly origin: string;
  /**
   * The origin the pairing was made on, which a key transition names. A host
   * announces its transition on every address it serves, so a route other
   * than the paired origin still stages it. The route's own origin when absent.
   */
  readonly pairedOrigin?: string;
  readonly trust: ListenerOriginTrust;
  readonly port: PinnedListenerExchangePort;
  readonly now?: () => number;
  readonly hostId?: string;
  readonly onTrust?: (
    previous: ListenerOriginTrust,
    next: ListenerOriginTrust,
  ) => Promise<void> | void;
  /**
   * The port carries the bytes through the hub's relay rather than dialling:
   * no name is resolved and no address judged, since none is reached from
   * here. The pin rule is the same.
   */
  readonly throughRelay?: true;
  /**
   * Connections to this computer, on this way to it, that wait for another
   * request. The caller owns them, since it knows when they must be dropped.
   */
  readonly kept?: KeptListenerConnections<ListenerConnection>;
}): ListenerFetch {
  const { hostname, port, hostHeader } = readListenerOrigin(options.origin);
  const now = options.now ?? Date.now;
  const encoder = new TextEncoder();
  let trust = options.trust;
  const remember = async (
    previous: ListenerOriginTrust,
    next: ListenerOriginTrust,
  ): Promise<void> => {
    if (JSON.stringify(trust) === JSON.stringify(next)) return;
    if (JSON.stringify(trust) !== JSON.stringify(previous))
      throw new TypeError("The computer's listener trust changed.");
    await options.onTrust?.(previous, next);
    trust = next;
  };

  // Over the relay the tunnel is what fails to answer; directly, the dial.
  const unreachableStage = (
    reason: "unreachable" | "handshake-failed" | "connection-failed",
  ): ListenerUnreachableStage =>
    reason === "handshake-failed"
      ? "certificate"
      : options.throughRelay === true
        ? "relay"
        : "reach";

  /** A waiting connection that still reaches the computer; undefined when a new one is needed. */
  const takeKept = async (
    kept: KeptListenerConnections<ListenerConnection>,
    pins: ReadonlyArray<string>,
    signal: AbortSignal | undefined,
  ): Promise<ListenerConnection | undefined> => {
    const waiting = kept.take(pins);
    if (waiting === undefined) return undefined;
    const { connection, sure } = waiting;
    const { generation } = kept;
    if (
      (sure ||
        (await stillAnswers(connection, encoder.encode(healthRequest(hostHeader)), signal))) &&
      generation === kept.generation
    ) {
      return connection;
    }
    connection.close();
    // What silenced this one has silenced the others that wait.
    if (!givenUp(signal) && generation === kept.generation) kept.drop();
    return undefined;
  };

  /** A connection no request was written on; undefined when it does not open or takes only one. */
  const openEmpty = async (
    address: string,
    pins: ReadonlyArray<string>,
  ): Promise<ListenerConnection | undefined> => {
    const request = new Uint8Array(0);
    const asked = { address, port, serverName: undefined, pins, request, signal: undefined };
    const opening = await options.port.open(asked);
    if (opening.status !== "opened") return undefined;
    const connection = new ListenerConnection(opening);
    if (connection.reusable) return connection;
    connection.close();
    return undefined;
  };

  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== options.origin && !url.startsWith(`${options.origin}/`)) {
      throw new TypeError("A listener fetch reaches only the origin it was made for.");
    }
    const target = url
      .slice(options.origin.length)
      .replace(/#.*$/, "")
      // As the platform's own fetch writes an address it was given as text.
      .replace(/[^\u0000-\u007f]+/g, encodeURIComponent);
    const path = target === "" ? "/" : target;
    const fromRequest = typeof input === "object" && !(input instanceof URL) ? input : undefined;
    const signal = init?.signal ?? fromRequest?.signal ?? undefined;
    signal?.throwIfAborted();
    const method = (init?.method ?? fromRequest?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? fromRequest?.headers);
    const body = await requestBody(init, fromRequest, encoder);

    const previous = trust;
    // A key on its way in is judged at a handshake, so meanwhile each request
    // opens its own connection, and one kept would only take up a place.
    const kept = previous.staged === undefined ? options.kept : undefined;
    let pins = acceptedPins(previous, now());
    if (pins.length === 0) {
      // Nothing this exchange may accept: a platform trust, or only pins
      // naming a hash this client does not know.
      throw new ListenerTrustRefused(refusalFor(options.trust, undefined, now()));
    }
    const judged =
      options.throughRelay === true
        ? { address: hostname }
        : await privateAddressOf(options.port, hostname);

    const lines = [`${method} ${path} HTTP/1.1`, hostHeader];
    headers.forEach((value, name) => {
      if (!FRAMING_HEADERS.has(name.toLowerCase())) lines.push(`${name}: ${value}`);
    });
    lines.push(kept === undefined ? "Connection: close" : "Connection: keep-alive");
    // At home the way is quick, and packing would only cost both ends work.
    if (options.throughRelay === true) lines.push(`${RELAYED_PACKING_HEADER}: gzip`);
    if (body !== undefined || method === "POST" || method === "PUT" || method === "PATCH") {
      lines.push(`Content-Length: ${body?.byteLength ?? 0}`);
    }
    const head = headBytes(lines);
    const request = new Uint8Array(head.byteLength + (body?.byteLength ?? 0));
    request.set(head, 0);
    if (body !== undefined) request.set(body, head.byteLength);

    // Resolving and reading the body awaited; an abort meanwhile must stop
    // the request before anything is dialled, not discard its answer after.
    signal?.throwIfAborted();
    const hello = path.split("?", 1)[0] === "/api/remote/hello";
    let connectionTrust = previous;
    // A hello asks who answers there now, so it opens a connection too.
    let connection = kept === undefined || hello ? undefined : await takeKept(kept, pins, signal);
    if (givenUp(signal)) {
      connection?.close();
      throw signal?.reason;
    }
    const generation = kept?.generation ?? 0;
    if (previous.staged !== undefined) {
      // Native open writes its supplied bytes before returning. Probe with no
      // HTTP bytes so promotion is durable before a request can leave. The
      // actual exchange accepts only this exact proved key, closing the race
      // between the two handshakes without replaying an application request.
      const probe = await options.port.open({
        address: judged.address,
        port,
        serverName: undefined,
        pins,
        request: new Uint8Array(0),
        signal,
      });
      if (probe.status === "failed") throw new ListenerUnreachable(unreachableStage(probe.reason));
      if (probe.status === "refused")
        throw new ListenerTrustRefused(refusalFor(previous, probe.servedPin, now()));
      try {
        if (!pins.includes(probe.servedPin)) throw new ListenerTrustRefused("pin-mismatch");
        const accepted = judgeListenerCertificate({
          trust: previous,
          servedPin: probe.servedPin,
          platformTrusted: false,
          now: now(),
        });
        if (accepted.status !== "accepted") throw new ListenerTrustRefused(accepted.reason);
        connectionTrust = accepted.trust;
        pins = [probe.servedPin];
      } finally {
        probe.close();
      }
      await remember(previous, connectionTrust);
      signal?.throwIfAborted();
    }
    if (connection === undefined) {
      if (hello) {
        const accepted = pins;
        kept?.openAhead(AHEAD_CONNECTIONS, AHEAD_MS, () => openEmpty(judged.address, accepted));
      }
      const opening = await options.port.open({
        address: judged.address,
        port,
        serverName: undefined,
        pins,
        request,
        signal,
      });
      // Only a failure before the request was written leaves it unsent.
      if (opening.status === "failed") {
        throw opening.reason === "connection-failed"
          ? new TypeError("The listener could not be reached.")
          : new ListenerUnreachable(unreachableStage(opening.reason));
      }
      if (opening.status === "refused") {
        throw new ListenerTrustRefused(refusalFor(options.trust, opening.servedPin, now()));
      }
      // The exchange already refused any other key; a reply under a key the
      // rule does not accept is never read.
      if (!pins.includes(opening.servedPin)) {
        opening.close();
        throw new ListenerTrustRefused(refusalFor(options.trust, opening.servedPin, now()));
      }
      connection = new ListenerConnection(opening);
    } else {
      connection.write(request);
    }
    const reply = connection;
    /** Until its reply was read to the end; after that another request may have the connection. */
    let ours = true;
    const abort = (): void => reply.close();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (givenUp(signal)) throw signal?.reason;
      const judgedTrust = judgeListenerCertificate({
        trust: connectionTrust,
        servedPin: reply.servedPin,
        platformTrusted: false,
        now: now(),
      });
      if (judgedTrust.status !== "accepted") throw new ListenerTrustRefused(judgedTrust.reason);
      await remember(connectionTrust, judgedTrust.trust);
      const response = await readHttpResponse(reply, method, (keepMs) => {
        signal?.removeEventListener("abort", abort);
        ours = false;
        if (kept !== undefined && keepMs !== undefined && reply.reusable) {
          kept.keep(reply, keepMs, generation);
        } else reply.close();
      });
      await remember(
        judgedTrust.trust,
        await listenerTrustAfterResponse({
          header:
            method === "GET" && hello ? response.headers.get(LISTENER_KEY_TRANSITION_HEADER) : null,
          origin: options.pairedOrigin ?? options.origin,
          ...(options.hostId === undefined ? {} : { hostId: options.hostId }),
          trust: judgedTrust.trust,
          now: now(),
        }),
      );
      return response;
    } catch (error) {
      signal?.removeEventListener("abort", abort);
      if (ours) reply.close();
      if (givenUp(signal)) throw signal?.reason;
      throw error;
    }
  };
}

/** A pinned listener's origin, taken apart for dialling it and naming it. */
function readListenerOrigin(origin: string): {
  readonly hostname: string;
  readonly port: number;
  readonly hostHeader: string;
} {
  const match = HTTPS_ORIGIN.exec(origin);
  const host = match?.[1];
  if (match === null || host === undefined) {
    throw new Error("A listener origin must be exactly an HTTPS origin.");
  }
  return {
    hostname: host.replace(/^\[(.*)\]$/, "$1"),
    port: match[2] === undefined ? 443 : Number(match[2]),
    hostHeader: `Host: ${host}${match[2] === undefined ? "" : `:${match[2]}`}`,
  };
}

/** The address a listener's name is dialled at, once every address it has is judged private. */
async function privateAddressOf(
  port: PinnedListenerExchangePort,
  hostname: string,
): Promise<{ readonly address: string }> {
  let addresses: ReadonlyArray<string>;
  try {
    const isAddress = IPV4_LITERAL.test(hostname) || hostname.includes(":");
    addresses = isAddress ? [hostname] : await port.resolve(hostname);
  } catch {
    throw new ListenerUnreachable("address");
  }
  // The phone's modules answer a name that no longer resolves, as a
  // private DNS name does away from home, with no addresses rather than a
  // failure. There is no address to refuse and nothing was sent.
  if (addresses.length === 0) throw new ListenerUnreachable("address");
  const judgement = judgeListenerAddresses(addresses);
  if (judgement.status === "refused") throw new ListenerTrustRefused(judgement.reason);
  return judgement;
}

/** A listener connection that switched protocols: bytes both ways until either end closes. */
export interface ListenerSocket {
  /** The next bytes the listener sent; undefined once the connection ended or failed. */
  readonly read: () => Promise<Uint8Array | undefined>;
  /** Answers once the connection took the bytes, and false when it is gone. */
  readonly write: (bytes: Uint8Array) => Promise<boolean>;
  readonly close: () => void;
}

export type ListenerUpgradeAnswer =
  | {
      readonly status: "switched";
      readonly headers: ReadonlyArray<ListenerHeader>;
      readonly socket: ListenerSocket;
    }
  /** The listener answered without switching, as it does to refuse. */
  | { readonly status: "answered"; readonly response: Response };

export type ListenerUpgrade = (
  /** The path and query, sent as they are. */
  pathQuery: string,
  headers: ReadonlyArray<ListenerHeader>,
  signal?: AbortSignal,
) => Promise<ListenerUpgradeAnswer>;

/**
 * A WebSocket upgrade to one pinned listener, under the trust rule and
 * judgement of {@link createExchangeListenerFetch}. The caller names every
 * header but `Host`, the connection's own included. It accepts the current pin
 * alone: a key on its way in is taken up by an ordinary request, which stores
 * it before anything is sent, and the page asks for its socket again.
 */
export function createExchangeListenerUpgrade(options: {
  readonly origin: string;
  readonly trust: () => ListenerOriginTrust;
  readonly port: PinnedListenerExchangePort;
  readonly now?: () => number;
}): ListenerUpgrade {
  const { hostname, port, hostHeader } = readListenerOrigin(options.origin);
  const now = options.now ?? Date.now;
  return async (pathQuery, headers, signal) => {
    if (!pathQuery.startsWith("/") || /\s/.test(pathQuery)) {
      throw new TypeError("An upgrade names a path on the listener.");
    }
    const trust: ListenerOriginTrust = { current: options.trust().current };
    const pins = acceptedPins(trust, now());
    if (pins.length === 0) throw new ListenerTrustRefused(refusalFor(trust, undefined, now()));
    const { address } = await privateAddressOf(options.port, hostname);
    signal?.throwIfAborted();
    const lines = [`GET ${pathQuery} HTTP/1.1`, hostHeader];
    for (const [name, value] of headers) {
      if (name.toLowerCase() !== "host") lines.push(`${name}: ${value}`);
    }
    const opening = await options.port.open({
      address,
      port,
      serverName: undefined,
      pins,
      request: headBytes(lines),
      signal,
    });
    if (opening.status === "failed") {
      throw opening.reason === "connection-failed"
        ? new TypeError("The listener could not be reached.")
        : new ListenerUnreachable(opening.reason === "handshake-failed" ? "certificate" : "reach");
    }
    if (opening.status === "refused") {
      throw new ListenerTrustRefused(refusalFor(trust, opening.servedPin, now()));
    }
    const connection = new ListenerConnection(opening);
    const abort = (): void => connection.close();
    signal?.addEventListener("abort", abort, { once: true });
    const { send } = opening;
    try {
      if (!pins.includes(opening.servedPin)) {
        throw new ListenerTrustRefused(refusalFor(trust, opening.servedPin, now()));
      }
      if (givenUp(signal)) throw signal?.reason;
      const head = await readHttpHead(connection);
      if (head.code !== 101) {
        const response = answeredResponse(connection, head, "GET", () => {
          signal?.removeEventListener("abort", abort);
          connection.close();
        });
        return { status: "answered", response };
      }
      if (send === undefined) throw new TypeError("This connection cannot carry a WebSocket.");
      let closed = false;
      const close = (): void => {
        closed = true;
        signal?.removeEventListener("abort", abort);
        connection.close();
      };
      return {
        status: "switched",
        headers: head.pairs,
        socket: {
          read: async () => {
            try {
              return await connection.some(READ_AHEAD_BYTES);
            } catch {
              return undefined;
            }
          },
          write: async (bytes) => {
            if (closed) return false;
            try {
              return await send(bytes);
            } catch {
              return false;
            }
          },
          close,
        },
      };
    } catch (error) {
      signal?.removeEventListener("abort", abort);
      connection.close();
      if (givenUp(signal)) throw signal?.reason;
      throw error;
    }
  };
}

/** Whether the caller gave up, read afresh: it may at any wait. */
function givenUp(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** The pins a handshake may accept now: the current trust and a staged one still in its window. */
function acceptedPins(trust: ListenerOriginTrust, now: number): ReadonlyArray<string> {
  const pins: string[] = [];
  const add = (candidate: ListenerTrust): void => {
    if (candidate.kind !== "pinned") return;
    // The rule itself decides whether a pin's algorithm is known.
    const judged = judgeListenerCertificate({
      trust: { current: candidate },
      servedPin: candidate.pin,
      platformTrusted: false,
      now,
    });
    if (judged.status === "accepted") pins.push(candidate.pin);
  };
  add(trust.current);
  if (trust.staged !== undefined) {
    const until = Date.parse(trust.staged.until);
    if (until > now && until - now <= MAX_STAGED_TRUST_WINDOW_MS) add(trust.staged.trust);
  }
  return pins;
}

function refusalFor(trust: ListenerOriginTrust, servedPin: string | undefined, now: number) {
  const judged = judgeListenerCertificate({ trust, servedPin, platformTrusted: false, now });
  return judged.status === "refused" ? judged.reason : "pin-mismatch";
}

async function requestBody(
  init: RequestInit | undefined,
  fromRequest: Request | undefined,
  encoder: TextEncoder,
): Promise<Uint8Array | undefined> {
  const body = init?.body ?? undefined;
  if (body === undefined || body === null) {
    if (fromRequest === undefined || fromRequest.body === null) return undefined;
    return encoder.encode(await fromRequest.text());
  }
  if (typeof body === "string") return encoder.encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  throw new TypeError("A listener fetch sends only a text or byte body.");
}

/**
 * A request's head as it goes out. A value is one byte a character, so what a
 * page sent passes on unchanged. One holding a wider character, such as a file
 * name, goes as UTF-8, where no byte can end its line.
 */
function headBytes(lines: ReadonlyArray<string>): Uint8Array<ArrayBuffer> {
  const sent = lines.map((line) =>
    /[^\u0000-\u00ff]/.test(line) ? latin1Text(new TextEncoder().encode(line)) : line,
  );
  return latin1Bytes(`${sent.join("\r\n")}\r\n\r\n`);
}

const UTF8_DECODER = new TextDecoder();

/** An opened exchange: its bytes, buffered only as far as framing needs, and what it may carry next. */
export class ListenerConnection implements KeepableConnection {
  readonly #opening: Extract<PinnedListenerExchangeOpening, { readonly status: "opened" }>;
  #heardAt = Date.now();
  #chunks: Uint8Array<ArrayBuffer>[] = [];
  #headOffset = 0;
  #available = 0;
  #ended = false;
  #closed = false;
  /** The read that waits while nothing is asked, which the next reply then starts with. */
  #ahead: Promise<PinnedListenerExchangeRead> | undefined;
  #resting = false;

  constructor(opening: Extract<PinnedListenerExchangeOpening, { readonly status: "opened" }>) {
    this.#opening = opening;
  }

  get heardAt(): number {
    return this.#heardAt;
  }

  get servedPin(): string {
    return this.#opening.servedPin;
  }

  /** Whether another request may follow the reply just read; bytes past its end belong to nothing. */
  get reusable(): boolean {
    return (
      this.#opening.write !== undefined && !this.#closed && !this.#ended && this.#available === 0
    );
  }

  write(request: Uint8Array): void {
    this.#opening.write?.(request);
  }

  rest(gone: () => void): void {
    this.#resting = true;
    const ahead = this.#opening
      .read()
      .catch((): PinnedListenerExchangeRead => ({ status: "failed" }));
    this.#ahead = ahead;
    // Anything that comes while nothing was asked ends the connection: the
    // computer closed it, or it says what no request called for.
    void ahead.then(() => {
      if (this.#resting) gone();
    });
  }

  wake(): boolean {
    this.#resting = false;
    return !this.#closed;
  }

  /** Reads more bytes into the chunk queue; false once the listener closed the connection. */
  async #fill(): Promise<boolean> {
    // A closed exchange is read no further, whatever the module would answer.
    if (this.#ended || this.#closed) return false;
    const next = await (this.#ahead ?? this.#opening.read());
    this.#ahead = undefined;
    if (next.status === "failed") throw new TypeError("The listener connection failed.");
    if (next.status === "end") {
      this.#ended = true;
      return false;
    }
    this.#heardAt = Date.now();
    if (next.chunk.byteLength > 0) {
      const chunk: Uint8Array<ArrayBuffer> =
        next.chunk.buffer instanceof ArrayBuffer
          ? (next.chunk as Uint8Array<ArrayBuffer>)
          : new Uint8Array(next.chunk);
      this.#chunks.push(chunk);
      this.#available += chunk.byteLength;
    }
    return true;
  }

  #consume(count: number): Uint8Array<ArrayBuffer> {
    if (count === 0) return new Uint8Array(0);
    const first = this.#chunks[0];
    if (first !== undefined && first.byteLength - this.#headOffset >= count) {
      const taken = first.subarray(this.#headOffset, this.#headOffset + count);
      this.#headOffset += count;
      this.#available -= count;
      if (this.#headOffset >= first.byteLength) {
        this.#chunks.shift();
        this.#headOffset = 0;
      }
      return taken;
    }
    const out = new Uint8Array(count);
    let written = 0;
    while (written < count) {
      const head = this.#chunks[0];
      if (head === undefined) break;
      const remaining = head.byteLength - this.#headOffset;
      const take = Math.min(remaining, count - written);
      out.set(head.subarray(this.#headOffset, this.#headOffset + take), written);
      written += take;
      this.#headOffset += take;
      this.#available -= take;
      if (this.#headOffset >= head.byteLength) {
        this.#chunks.shift();
        this.#headOffset = 0;
      }
    }
    return out;
  }

  #skip(count: number): void {
    let left = count;
    while (left > 0) {
      const head = this.#chunks[0];
      if (head === undefined) break;
      const remaining = head.byteLength - this.#headOffset;
      if (remaining > left) {
        this.#headOffset += left;
        this.#available -= left;
        return;
      }
      left -= remaining;
      this.#available -= remaining;
      this.#chunks.shift();
      this.#headOffset = 0;
    }
  }

  #byteAt(offset: number): number {
    let cursor = offset;
    for (let i = 0; i < this.#chunks.length; i += 1) {
      const chunk = this.#chunks[i];
      if (chunk === undefined) break;
      const start = i === 0 ? this.#headOffset : 0;
      const len = chunk.byteLength - start;
      if (cursor < len) return chunk[start + cursor] ?? -1;
      cursor -= len;
    }
    return -1;
  }

  #findDelimiter(delimiter: ReadonlyArray<number>, startOffset: number): number {
    const firstByte = delimiter[0];
    if (firstByte === undefined || this.#available < delimiter.length) return -1;
    const limit = this.#available - delimiter.length;
    const head = this.#chunks[0];
    if (this.#chunks.length === 1 && head !== undefined) {
      const view = this.#headOffset === 0 ? head : head.subarray(this.#headOffset);
      for (let index = startOffset; index <= limit; index += 1) {
        const hit = view.indexOf(firstByte, index);
        if (hit < 0 || hit > limit) return -1;
        let matched = true;
        for (let k = 1; k < delimiter.length; k += 1) {
          if (view[hit + k] !== delimiter[k]) {
            matched = false;
            break;
          }
        }
        if (matched) return hit;
        index = hit;
      }
      return -1;
    }
    for (let index = startOffset; index <= limit; index += 1) {
      if (this.#byteAt(index) !== firstByte) continue;
      let matched = true;
      for (let k = 1; k < delimiter.length; k += 1) {
        if (this.#byteAt(index + k) !== delimiter[k]) {
          matched = false;
          break;
        }
      }
      if (matched) return index;
    }
    return -1;
  }

  /** Everything up to `delimiter`, which is consumed and not returned. */
  async until(delimiter: ReadonlyArray<number>, max: number): Promise<Uint8Array<ArrayBuffer>> {
    let scanned = 0;
    for (;;) {
      const index = this.#findDelimiter(delimiter, scanned);
      if (index >= 0) {
        const found = this.#consume(index);
        this.#skip(delimiter.length);
        return found;
      }
      if (this.#available > max) throw unreadable();
      scanned = Math.max(0, this.#available - delimiter.length + 1);
      if (!(await this.#fill())) throw unreadable();
    }
  }

  /** Up to `max` bytes, waiting for at least one; undefined once the connection ended. */
  async some(max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
    while (this.#available === 0) {
      if (!(await this.#fill())) return undefined;
    }
    return this.#consume(Math.min(max, this.#available));
  }

  /** Exactly `count` bytes, or a refusal when the connection ends first. */
  async exactly(count: number): Promise<Uint8Array<ArrayBuffer>> {
    while (this.#available < count) {
      if (!(await this.#fill())) throw unreadable();
    }
    return this.#consume(count);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#resting = false;
    this.#chunks = [];
    this.#headOffset = 0;
    this.#available = 0;
    this.#opening.close();
  }
}

/**
 * Reads one HTTP/1.1 reply's head, then hands its body over as a stream that
 * delivers bytes as the listener sends them. A head, length, or chunking that
 * does not add up fails the response or its stream, so a truncated body never
 * reads as a complete one. `end` is told once when nothing more will be
 * read, with how long the connection may then wait for another request, and
 * closes or keeps it.
 */
async function readHttpResponse(
  reply: ListenerConnection,
  method: string,
  end: (keepMs: number | undefined) => void,
): Promise<Response> {
  const head = await readHttpHead(reply);
  if (head.code < 200) throw unreadable();
  return answeredResponse(reply, head, method, end);
}

/** One header line as the listener wrote it, its name in the listener's own case. */
export type ListenerHeader = readonly [name: string, value: string];

interface HttpHead {
  readonly code: number;
  readonly statusLine: string;
  readonly pairs: ReadonlyArray<ListenerHeader>;
}

async function readHttpHead(reply: ListenerConnection): Promise<HttpHead> {
  const head = latin1Text(await reply.until([13, 10, 13, 10], MAX_HEAD_BYTES));
  const [statusLine = "", ...headerLines] = head.split("\r\n");
  const status = /^HTTP\/1\.[01] ([1-5][0-9]{2})(?: .*)?$/.exec(statusLine);
  if (status === null) throw unreadable();
  const pairs = headerLines.map((line): ListenerHeader => {
    const colon = line.indexOf(":");
    if (colon <= 0) throw unreadable();
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  });
  return { code: Number(status[1]), statusLine, pairs };
}

function answeredResponse(
  reply: ListenerConnection,
  { code, statusLine, pairs }: HttpHead,
  method: string,
  end: (keepMs: number | undefined) => void,
): Response {
  let ended = false;
  // A reader may still cancel a body that arrived whole, when the connection
  // already carries someone else's request.
  const settled = (keepMs: number | undefined): void => {
    if (ended) return;
    ended = true;
    end(keepMs);
  };
  const headers = new Headers();
  for (const [name, value] of pairs) headers.append(name, value);
  const keepMs = keptFor(statusLine, headers);
  const chunked = /(?:^|,)\s*chunked\s*$/i.test(headers.get("transfer-encoding") ?? "");
  const lengthText = headers.get("content-length");
  if (!chunked && lengthText !== null && !/^[0-9]+$/.test(lengthText)) throw unreadable();
  if (method === "HEAD" || code === 204 || code === 205 || code === 304) {
    settled(keepMs);
    return new PinnedListenerResponse(code, headers, null, pairs);
  }
  headers.delete("transfer-encoding");
  const packed = headers.get(RELAYED_PACKING_HEADER);
  headers.delete(RELAYED_PACKING_HEADER);
  if (packed !== null && packed !== "gzip") throw unreadable();
  let remaining = chunked ? 0 : lengthText === null ? Number.POSITIVE_INFINITY : Number(lengthText);
  let chunksDone = false;
  const finish = (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>): void => {
    // A reply that ends with its connection leaves nothing to keep.
    settled(remaining === 0 ? keepMs : undefined);
    controller.close();
  };
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull: async (controller) => {
        try {
          if (chunked) {
            if (chunksDone) return finish(controller);
            if (remaining === 0) {
              const sizeLine = latin1Text(await reply.until([13, 10], 1024));
              const size = /^([0-9A-Fa-f]{1,8})(?:;.*)?$/.exec(sizeLine)?.[1];
              if (size === undefined) throw unreadable();
              remaining = Number.parseInt(size, 16);
              if (remaining === 0) {
                // Trailers, if any, end with an empty line.
                while ((await reply.until([13, 10], MAX_HEAD_BYTES)).byteLength > 0);
                chunksDone = true;
                return finish(controller);
              }
            }
            const data = await reply.some(remaining);
            if (data === undefined) throw unreadable();
            remaining -= data.byteLength;
            if (remaining === 0) await reply.exactly(2).then(requireCrlf);
            controller.enqueue(data);
            return;
          }
          if (remaining === 0) return finish(controller);
          const data = await reply.some(Math.min(remaining, 64 * 1024));
          if (data === undefined) {
            if (Number.isFinite(remaining)) throw unreadable();
            return finish(controller);
          }
          remaining -= data.byteLength;
          controller.enqueue(data);
        } catch (error) {
          settled(undefined);
          controller.error(error);
        }
      },
      cancel: () => settled(undefined),
    },
    { highWaterMark: READ_AHEAD_BYTES, size: (chunk) => chunk?.byteLength ?? 0 },
  );
  if (packed === null) return new PinnedListenerResponse(code, headers, body, pairs);
  headers.delete("content-length");
  return new PinnedListenerResponse(code, headers, unpacked(body), pairs);
}

/** The answer a computer packed, whole: it packs only what it has whole itself. */
function unpacked(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull: async (controller) => {
      const bytes = gunzip(
        await everythingFrom(reader, RELAYED_PACKING_MAX_BYTES),
        RELAYED_PACKING_MAX_BYTES,
      );
      if (bytes.byteLength > 0) controller.enqueue(bytes);
      controller.close();
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

async function everythingFrom(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  mostBytes = Number.POSITIVE_INFINITY,
): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    parts.push(next.value);
    total += next.value.byteLength;
    if (total > mostBytes) {
      void reader.cancel().catch(() => undefined);
      throw unreadable();
    }
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

/**
 * How long a connection may wait for another request after this reply. Only a
 * computer that says so keeps it, and the wait here ends well before its own:
 * a request that crosses its closing would be lost without an answer.
 */
function keptFor(statusLine: string, headers: Headers): number | undefined {
  if (
    !statusLine.startsWith("HTTP/1.1") ||
    /(?:^|,)\s*close\s*(?:,|$)/i.test(headers.get("connection") ?? "")
  )
    return undefined;
  const seconds = /(?:^|,)\s*timeout=([0-9]{1,5})\s*(?:,|$)/i.exec(
    headers.get("keep-alive") ?? "",
  )?.[1];
  if (seconds === undefined) return undefined;
  const until = Number(seconds) * 1_000;
  return until - Math.min(KEPT_MARGIN_MS, until * 0.4);
}

/** The question that proves a waiting connection: every computer answers it, and it changes nothing. */
function healthRequest(hostHeader: string): string {
  return `GET /health HTTP/1.1\r\n${hostHeader}\r\nConnection: keep-alive\r\n\r\n`;
}

/** Whether a connection that waited a while still brings an answer back in time. */
async function stillAnswers(
  connection: ListenerConnection,
  question: Uint8Array,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const giveUp = (): void => connection.close();
  const timer = setTimeout(giveUp, KEPT_ANSWER_MS);
  signal?.addEventListener("abort", giveUp, { once: true });
  let keeps = false;
  try {
    connection.write(question);
    const response = await readHttpResponse(connection, "GET", (keepMs) => {
      keeps = keepMs !== undefined;
    });
    await response.arrayBuffer();
    return keeps && connection.reusable;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
  }
}

function requireCrlf(bytes: Uint8Array): void {
  if (bytes[0] !== 13 || bytes[1] !== 10) throw unreadable();
}

/**
 * A response whose body is the exchange's stream. The phone's `Response`
 * cannot hold a stream body, so the body and its readers are served here.
 */
class PinnedListenerResponse extends Response {
  #stream: ReadableStream<Uint8Array<ArrayBuffer>> | null;
  readonly #headerLines: ReadonlyArray<ListenerHeader>;

  constructor(
    status: number,
    headers: Headers,
    stream: ReadableStream<Uint8Array<ArrayBuffer>> | null,
    headerLines: ReadonlyArray<ListenerHeader>,
  ) {
    super(null, { status, headers });
    this.#stream = stream;
    this.#headerLines = headerLines;
  }

  get headerLines(): ReadonlyArray<ListenerHeader> {
    return this.#headerLines;
  }

  override get body(): ReadableStream<Uint8Array<ArrayBuffer>> | null {
    return this.#stream;
  }

  override async arrayBuffer(): Promise<ArrayBuffer> {
    const bytes = await this.bytes();
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
      return bytes.buffer;
    }
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    return copy;
  }

  override async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#stream === null) return new Uint8Array(0);
    return await everythingFrom(this.#stream.getReader());
  }

  override async text(): Promise<string> {
    return UTF8_DECODER.decode(await this.bytes());
  }

  override async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  override clone(): Response {
    if (this.#stream === null) {
      return new PinnedListenerResponse(
        this.status,
        new Headers(this.headers),
        null,
        this.#headerLines,
      );
    }
    const [left, right] = this.#stream.tee();
    this.#stream = left;
    return new PinnedListenerResponse(
      this.status,
      new Headers(this.headers),
      right,
      this.#headerLines,
    );
  }
}

/**
 * A listener's answer header by header, each `Set-Cookie` its own line. The
 * phone's `Headers` joins repeated names into one value and offers no way to
 * take cookies apart again. A response from any other `fetch` gives what its
 * `Headers` holds.
 */
export function listenerHeaderLines(response: Response): ReadonlyArray<ListenerHeader> {
  if (response instanceof PinnedListenerResponse) return response.headerLines;
  const lines: ListenerHeader[] = [];
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") lines.push([name, value]);
  });
  for (const cookie of response.headers.getSetCookie?.() ?? []) lines.push(["set-cookie", cookie]);
  return lines;
}

function unreadable(): TypeError {
  return new TypeError("The listener sent a reply Octant cannot read.");
}

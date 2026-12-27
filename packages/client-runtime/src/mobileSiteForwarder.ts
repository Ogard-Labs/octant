// The phone's way to show a dev server that runs on a paired computer in the
// app's own web view. A web view can neither check the computer's pin nor sign
// a request, so for as long as one page is open this answers on the phone's
// 127.0.0.1, on a port the system picks, and carries each request to the
// host's proxy route under the grant the host gave for that server.
//
// Every app on the phone can connect to that port. The page is therefore
// reached only with a value nothing but the web view is given: the address it
// opens holds a token that works once, and the answer to it sets an HttpOnly
// cookie every later request must carry. A forwarder serves one page and dies
// with it, so neither value outlives the page.
//
// It holds no key and no authority: the proxy client signs each request, and
// the host judges it again against the grant.

import { REMOTE_SERVER_PROXY_RELAYED, REMOTE_SERVER_PROXY_RELAYED_HEADER } from "@octant/contracts";
import {
  REMOTE_SERVER_PAGE_ACCESS_COOKIE,
  REMOTE_SERVER_PAGE_MAX_BODY_BYTES,
  judgeRemoteServerPageRequest,
  remoteServerPageAccessCookie,
  remoteServerPageResponseHeaders,
  remoteServerPageUpstreamHeaders,
  type RemoteServerRelayHeader,
} from "@octant/domain";
import { latin1Bytes } from "./latin1";
import {
  loopbackResponseHead,
  LoopbackRequestReader,
  onlyHeader,
  type LoopbackRequestHead,
  type LoopbackSocket,
} from "./mobileSiteHttp";
import {
  listenerHeaderLines,
  type ListenerSocket,
  type ListenerUpgrade,
  type ListenerUpgradeAnswer,
} from "./pinnedListenerExchange";
import {
  REFUSAL_HEADERS,
  refusalHtml,
  withSignature,
  type PageRefusal,
} from "./remoteServerPageRelay";
import type { RemoteServerRelayRequest, RemoteServerRelaySigning } from "./remoteServerProxyClient";

export type { LoopbackSocket } from "./mobileSiteHttp";

/** A port open on 127.0.0.1 alone, for as long as one page is shown. */
export interface LoopbackListener {
  readonly port: number;
  /** The next connection; undefined once the port has closed, for whatever reason. */
  readonly accept: () => Promise<LoopbackSocket | undefined>;
  /** Closes the port and every connection it took. */
  readonly stop: () => void;
}

/** Opens the port; undefined where the platform would not. */
export type LoopbackListenerPort = () => Promise<LoopbackListener | undefined>;

export interface MobileSiteHostRequest {
  readonly method: string;
  readonly pathQuery: string;
  readonly headers: ReadonlyArray<RemoteServerRelayHeader>;
  readonly body: Uint8Array | undefined;
  readonly signal: AbortSignal;
}

/**
 * Why a page can no longer be reached, however often it is loaded again:
 *
 * - `server-stopped`: the host closed the grant, as when the server stops.
 * - `access-ended`: the host no longer takes this phone's session for it.
 * - `port-closed`: the phone itself closed the port under the page.
 */
export type MobileSiteEnd = "server-stopped" | "access-ended" | "port-closed";

/** The sentences the web view shows where the page would be. */
export interface MobileSitePageCopy {
  readonly notOpened: string;
  readonly unreadable: string;
  readonly otherSite: string;
  readonly serviceWorker: string;
  readonly download: string;
  readonly uploadTooLarge: string;
  readonly busy: string;
  readonly unreachable: string;
  readonly serverSilent: string;
  readonly ended: Readonly<Record<MobileSiteEnd, string>>;
}

export interface MobileSiteForwarderOptions {
  readonly grant: { readonly grantId: string; readonly port: number };
  /** The host's private listener origin the proxy session was made on. */
  readonly listenerOrigin: string;
  readonly listen: LoopbackListenerPort;
  readonly sign: (request: RemoteServerRelayRequest) => Promise<RemoteServerRelaySigning>;
  /** Sends one request to the host. Rejects when it cannot be reached. */
  readonly sendToHost: (request: MobileSiteHostRequest) => Promise<Response>;
  /** Sends a page's WebSocket upgrade, as its live reload asks for, to the host. */
  readonly upgradeToHost: ListenerUpgrade;
  readonly copy: MobileSitePageCopy;
  /** Told once, when the page can no longer be reached and must be opened again. */
  readonly onEnded: (reason: MobileSiteEnd) => void;
  readonly now?: () => number;
}

export interface MobileSiteForwarder {
  /** `http://127.0.0.1:<port>`: the page's origin on the phone. */
  readonly pageOrigin: string;
  /** An address for the web view that opens `path` once, within a minute. */
  readonly entryUrl: (path?: string) => string;
  /** Closes the port, every connection and every request under way. */
  readonly stop: () => void;
}

/** The path that turns a one-time token into the page's cookie. */
export const MOBILE_SITE_ENTRY_PATH = "/.octant/open/";
const ENTRY_TTL_MS = 60_000;
/** Connections at once, the page's WebSockets among them. The host gives a device 32 requests. */
export const MOBILE_SITE_MAX_CONNECTIONS = 32;
/** How many of those may be ones that have not yet shown the page's cookie. */
export const MOBILE_SITE_MAX_UNPROVEN = 12;
/** The most the requests' bodies hold between them: two of the largest the host takes. */
export const MOBILE_SITE_MAX_HELD_BYTES = 2 * REMOTE_SERVER_PAGE_MAX_BODY_BYTES;
/** How long a connection has to send its request's head. */
const HEAD_TIMEOUT_MS = 10_000;
/** How long an upload may take to arrive over the phone's own loopback. */
const BODY_TIMEOUT_MS = 30_000;

export async function openMobileSiteForwarder(
  options: MobileSiteForwarderOptions,
): Promise<MobileSiteForwarder | undefined> {
  const listener = await options.listen();
  if (listener === undefined) return undefined;
  const now = options.now ?? Date.now;
  const pageHost = `127.0.0.1:${String(listener.port)}`;
  const pageOrigin = `http://${pageHost}`;
  const grantPath = `/api/server-proxy/${options.grant.grantId}`;
  const secret = randomToken();
  const entries = new Map<string, { readonly path: string; readonly until: number }>();
  const connections = new Set<Connection>();
  const { copy } = options;
  let stopped = false;
  let ended = false;
  let heldBytes = 0;

  const end = (reason: MobileSiteEnd): void => {
    if (stopped || ended) return;
    ended = true;
    options.onEnded(reason);
  };

  const serve = async (connection: Connection): Promise<void> => {
    const { socket } = connection;
    const reader = new LoopbackRequestReader(socket);
    const read = await within(HEAD_TIMEOUT_MS, connection, reader.head());
    if (read === undefined || read.status === "gone") return;
    if (read.status === "refused") {
      return await refuse(socket, { status: read.code, message: copy.unreadable });
    }
    const { head } = read;
    // A name that resolves to this phone is no way in: only the address itself is.
    if (onlyHeader(head, "host") !== pageHost) {
      return await refuse(socket, { status: 404, message: copy.notOpened });
    }
    if (head.target.startsWith(MOBILE_SITE_ENTRY_PATH)) return await enter(socket, head);
    const presented = remoteServerPageAccessCookie(onlyHeader(head, "cookie"));
    const admission = judgeRemoteServerPageRequest({
      pageOrigin,
      secFetchSite: onlyHeader(head, "sec-fetch-site"),
      origin: onlyHeader(head, "origin"),
      accessPresented: presented !== undefined && sameSecret(presented, secret),
    });
    if (admission.status === "refused") {
      return await refuse(socket, {
        status: 403,
        message: admission.reason === "cross-site" ? copy.otherSite : copy.notOpened,
      });
    }
    connection.proven = true;
    // A worker would answer for the page itself: without the headers below, and after the page closed.
    if (onlyHeader(head, "service-worker") !== undefined) {
      return await refuse(socket, { status: 403, message: copy.serviceWorker });
    }
    if (head.headers.some(([name]) => name === "upgrade")) {
      return await switchProtocols(connection, reader, head);
    }
    await relay(connection, reader, head);
  };

  /** The web view's first request: spends the token and answers with the page's cookie. */
  const enter = async (socket: LoopbackSocket, head: LoopbackRequestHead): Promise<void> => {
    const token = head.target.slice(MOBILE_SITE_ENTRY_PATH.length);
    const entry = entries.get(token);
    entries.delete(token);
    if (head.method !== "GET" || entry === undefined || entry.until < now()) {
      return await refuse(socket, { status: 403, message: copy.notOpened });
    }
    await answer(socket, 303, [
      ["location", `${pageOrigin}${entry.path}`],
      [
        "set-cookie",
        `${REMOTE_SERVER_PAGE_ACCESS_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict`,
      ],
      ["cache-control", "no-store"],
      ["referrer-policy", "no-referrer"],
    ]);
  };

  const relay = async (
    connection: Connection,
    reader: LoopbackRequestReader,
    head: LoopbackRequestHead,
  ): Promise<void> => {
    const { socket } = connection;
    const room = MOBILE_SITE_MAX_HELD_BYTES - heldBytes;
    const limit = Math.min(REMOTE_SERVER_PAGE_MAX_BODY_BYTES, announcedBytes(head));
    if (limit > room) return await refuse(socket, busy());
    // Set aside before the first byte is read, so uploads that arrive together share one bound.
    heldBytes += limit;
    try {
      const read = await within(BODY_TIMEOUT_MS, connection, reader.body(head, limit));
      if (read === undefined || read.status === "gone") return;
      if (read.status === "refused") {
        return await refuse(socket, {
          status: read.code,
          message: read.code === 413 ? copy.uploadTooLarge : copy.unreadable,
        });
      }
      const { method } = head;
      const pathQuery = `${grantPath}${pathOf(head.target)}`;
      const bodyDigest = await sha256Hex(read.body);
      const ask = async (): Promise<Response | PageRefusal | undefined> => {
        const signing = await options.sign({
          grantId: options.grant.grantId,
          method,
          pathQuery,
          bodyDigest,
        });
        if (signing.status === "refused") return signingRefusal(signing.reason);
        if (connection.gone.aborted) return undefined;
        try {
          return await options.sendToHost({
            method,
            pathQuery,
            headers: withSignature(upstreamHeaders(head), signing.headers),
            body: method === "GET" || method === "HEAD" ? undefined : read.body,
            signal: connection.gone,
          });
        } catch {
          if (connection.gone.aborted) return undefined;
          return { status: 502, message: copy.unreachable };
        }
      };
      // The request is whole, so the page says nothing more: it only goes away.
      void untilGone(connection);
      let response = await ask();
      if (response instanceof Response && proofRefused(response)) {
        void response.body?.cancel().catch(() => undefined);
        response = await ask();
      }
      if (response === undefined) return;
      if (!(response instanceof Response)) return await refuse(socket, response);
      if (
        response.headers.get(REMOTE_SERVER_PROXY_RELAYED_HEADER) !== REMOTE_SERVER_PROXY_RELAYED
      ) {
        return await refuse(socket, await hostRefusal(response));
      }
      if (opensAsPage(head) && !showsAsPage(response)) {
        void response.body?.cancel().catch(() => undefined);
        return await refuse(socket, { status: 415, message: copy.download });
      }
      await passOn(socket, response, method);
    } finally {
      heldBytes -= limit;
    }
  };

  /** Streams the dev server's answer to the page, no faster than the web view takes it. */
  const passOn = async (
    socket: LoopbackSocket,
    response: Response,
    method: string,
  ): Promise<void> => {
    const headers = [
      ...remoteServerPageResponseHeaders({
        headers: listenerHeaderLines(response),
        pageOrigin,
        upstreamPort: options.grant.port,
      }).filter(([name]) => name !== "permissions-policy"),
      ["permissions-policy", DENIED_FEATURES] as const,
    ];
    const { status, body } = response;
    if (method === "HEAD" || status === 204 || status === 304 || body === null) {
      await body?.cancel().catch(() => undefined);
      const empty = method === "HEAD" || status === 204 || status === 304;
      return await answer(socket, status, empty ? headers : [...headers, ["content-length", "0"]]);
    }
    const reader = body.getReader();
    const open = await socket.write(
      loopbackResponseHead(status, [
        ...headers,
        ["transfer-encoding", "chunked"],
        ["connection", "close"],
      ]),
    );
    try {
      while (open) {
        const next = await reader.read();
        if (next.done) {
          await socket.write(LAST_CHUNK);
          socket.end();
          return;
        }
        if (next.value.byteLength > 0 && !(await socket.write(chunkOf(next.value)))) break;
      }
    } catch {
      // The host cut the answer short. Without its last chunk the page sees a
      // broken response rather than one that looks whole.
    }
    void reader.cancel().catch(() => undefined);
    socket.close();
  };

  /**
   * A page's WebSocket: the same admission and signature as any request, a
   * `GET` with an empty body. Once the host switches, bytes pass both ways
   * unchanged, each side read only as fast as the other takes it. The host
   * frames the socket, so its own message and buffer bounds hold here too.
   */
  const switchProtocols = async (
    connection: Connection,
    reader: LoopbackRequestReader,
    head: LoopbackRequestHead,
  ): Promise<void> => {
    const { socket } = connection;
    const key = onlyHeader(head, "sec-websocket-key");
    if (
      head.method !== "GET" ||
      onlyHeader(head, "upgrade")?.toLowerCase() !== "websocket" ||
      onlyHeader(head, "sec-websocket-version") !== "13" ||
      key === undefined
    ) {
      return await refuse(socket, { status: 400, message: copy.unreadable });
    }
    const pathQuery = `${grantPath}${pathOf(head.target)}`;
    const bodyDigest = await sha256Hex(new Uint8Array(0));
    const ask = async (): Promise<ListenerUpgradeAnswer | PageRefusal> => {
      const signing = await options.sign({
        grantId: options.grant.grantId,
        method: "GET",
        pathQuery,
        bodyDigest,
      });
      if (signing.status === "refused") return signingRefusal(signing.reason);
      try {
        return await options.upgradeToHost(
          pathQuery,
          [
            ...withSignature(upstreamHeaders(head), signing.headers),
            ["connection", "Upgrade"],
            ["upgrade", "websocket"],
          ],
          connection.gone,
        );
      } catch {
        return { status: 502, message: copy.unreachable };
      }
    };
    let upgraded = await ask();
    if (upgraded.status === "answered" && proofRefused(upgraded.response)) {
      void upgraded.response.body?.cancel().catch(() => undefined);
      upgraded = await ask();
    }
    if ("message" in upgraded) return await refuse(socket, upgraded);
    if (upgraded.status === "answered") {
      return await refuse(socket, await hostRefusal(upgraded.response));
    }
    const upstream = upgraded.socket;
    const accepted = switchedHeaders(upgraded.headers);
    if (accepted === undefined) {
      upstream.close();
      return await refuse(socket, { status: 502, message: copy.unreachable });
    }
    try {
      if (!(await socket.write(loopbackResponseHead(101, accepted)))) return;
      const early = reader.takeRest();
      if (early.byteLength > 0 && !(await upstream.write(early))) return;
      await Promise.race([carry(socket, upstream), carry(upstream, socket)]);
    } finally {
      upstream.close();
    }
  };

  const upstreamHeaders = (head: LoopbackRequestHead) =>
    remoteServerPageUpstreamHeaders({
      headers: head.headers,
      pageOrigin,
      listenerOrigin: options.listenerOrigin,
      grantPath,
    });

  const busy = (): PageRefusal => ({
    status: 503,
    message: copy.busy,
    extra: { "retry-after": "1" },
  });

  const signingRefusal = (
    reason: Extract<RemoteServerRelaySigning, { readonly status: "refused" }>["reason"],
  ): PageRefusal => {
    if (reason !== "grant-not-held") return { status: 400, message: copy.unreadable };
    end("access-ended");
    return { status: 410, message: copy.ended["access-ended"] };
  };

  /** The host's own answer in place of the page, in the phone's words. */
  const hostRefusal = async (response: Response): Promise<PageRefusal> => {
    const body = (await response.json().catch(() => ({}))) as {
      readonly kind?: unknown;
      readonly reason?: unknown;
    } | null;
    if (response.status === 401 || response.status === 403) {
      end("access-ended");
      return { status: 410, message: copy.ended["access-ended"] };
    }
    if (body?.kind === "remote-server-proxy-refused") {
      if (body.reason === "grant-closed") {
        end("server-stopped");
        return { status: 410, message: copy.ended["server-stopped"] };
      }
      return { status: 502, message: copy.serverSilent };
    }
    if (response.status === 413) return { status: 413, message: copy.uploadTooLarge };
    if (response.status === 429 || response.status === 503) return busy();
    return { status: 502, message: copy.unreachable };
  };

  const accept = async (): Promise<void> => {
    for (;;) {
      const socket = await listener.accept().catch(() => undefined);
      if (socket === undefined) break;
      const unproven = [...connections].filter((each) => !each.proven).length;
      if (
        stopped ||
        connections.size >= MOBILE_SITE_MAX_CONNECTIONS ||
        unproven >= MOBILE_SITE_MAX_UNPROVEN
      ) {
        socket.close();
        continue;
      }
      const connection = new Connection(socket);
      connections.add(connection);
      void serve(connection)
        .catch(() => connection.drop())
        .finally(() => {
          connections.delete(connection);
          connection.finished();
        });
    }
    if (!stopped) {
      end("port-closed");
      stop();
    }
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    entries.clear();
    for (const connection of connections) connection.drop();
    listener.stop();
  };

  void accept();
  return {
    pageOrigin,
    entryUrl: (path = "/") => {
      for (const [held, { until }] of entries) if (until < now()) entries.delete(held);
      const token = randomToken();
      entries.set(token, { path: pathOf(path), until: now() + ENTRY_TTL_MS });
      return `${pageOrigin}${MOBILE_SITE_ENTRY_PATH}${token}`;
    },
    stop,
  };

  /** A path on the page, normalised as the host will read it, so no dot segment climbs out of the grant. */
  function pathOf(target: string): string {
    const url = new URL(`${pageOrigin}${target}`);
    return `${url.pathname}${url.search}`;
  }
}

/**
 * What no page opened here may ask the phone for, frames inside it included.
 * Android's web view would otherwise lend a page the app's own microphone
 * permission without asking anyone.
 */
const DENIED_FEATURES = [
  "camera",
  "microphone",
  "geolocation",
  "display-capture",
  "bluetooth",
  "usb",
  "serial",
  "hid",
  "midi",
  "payment",
  "publickey-credentials-get",
  "publickey-credentials-create",
  "clipboard-read",
]
  .map((feature) => `${feature}=()`)
  .join(", ");

/**
 * Whether the host turned away the proof rather than the page. A proof is good
 * for moments, and one that waited too long behind others is no reason to end
 * the page: the request goes once more under a new one.
 */
function proofRefused(response: Response): boolean {
  return (
    response.status === 401 &&
    response.headers.get(REMOTE_SERVER_PROXY_RELAYED_HEADER) !== REMOTE_SERVER_PROXY_RELAYED
  );
}

/** Whether the web view asked for this to show it, in the page or a frame of it. */
function opensAsPage(head: LoopbackRequestHead): boolean {
  const destination = onlyHeader(head, "sec-fetch-dest");
  return destination === "document" || destination === "iframe" || destination === "frame";
}

const SHOWN_TYPES =
  /^(?:text|image|audio|video)\/|^application\/(?:[\w.+-]+\+)?(?:json|xml|javascript)$/;

/** Whether a web view shows an answer, rather than saving it as a file on the phone. */
function showsAsPage(response: Response): boolean {
  if (/^\s*attachment/i.test(response.headers.get("content-disposition") ?? "")) return false;
  const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  return type === undefined || type === "" || SHOWN_TYPES.test(type);
}

/** One connection from the web view, and what ends with it. */
class Connection {
  readonly socket: LoopbackSocket;
  proven = false;
  readonly #gone = new AbortController();

  constructor(socket: LoopbackSocket) {
    this.socket = socket;
  }

  /** Aborted once the page went away, so the host's side of its request ends too. */
  get gone(): AbortSignal {
    return this.#gone.signal;
  }

  drop(): void {
    this.#gone.abort();
    this.socket.close();
  }

  /** The request was answered: what was written still leaves, and nothing else is read. */
  finished(): void {
    this.#gone.abort();
    this.socket.end();
  }
}

/** What `work` gives, or undefined once its time is up and the connection was dropped. */
async function within<T>(
  ms: number,
  connection: Connection,
  work: Promise<T>,
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      connection.drop();
      resolve(undefined);
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Drops the connection when the page goes away. A second request on it is dropped too: each gets its own. */
async function untilGone(connection: Connection): Promise<void> {
  await connection.socket.read().catch(() => undefined);
  if (!connection.gone.aborted) connection.drop();
}

/** Carries bytes one way until either side has gone. */
async function carry(
  from: Pick<LoopbackSocket | ListenerSocket, "read">,
  to: Pick<LoopbackSocket | ListenerSocket, "write">,
): Promise<void> {
  for (;;) {
    const bytes = await from.read();
    if (bytes === undefined) return;
    if (bytes.byteLength > 0 && !(await to.write(bytes))) return;
  }
}

/**
 * The host's 101 as the page gets it, or undefined when it is not a WebSocket
 * the page asked for. The host switches only for a dev server that did, and says
 * so with the 101 alone. The web view checks the accept value against its own key.
 */
function switchedHeaders(
  headers: ReadonlyArray<RemoteServerRelayHeader>,
): ReadonlyArray<RemoteServerRelayHeader> | undefined {
  const answered = new Map(headers.map(([name, value]) => [name.toLowerCase(), value]));
  const accept = answered.get("sec-websocket-accept");
  if (
    answered.get("upgrade")?.toLowerCase() !== "websocket" ||
    accept === undefined ||
    answered.has("sec-websocket-extensions")
  ) {
    return undefined;
  }
  const protocol = answered.get("sec-websocket-protocol");
  return [
    ["Upgrade", "websocket"],
    ["Connection", "Upgrade"],
    ["Sec-WebSocket-Accept", accept],
    ...(protocol === undefined ? [] : [["Sec-WebSocket-Protocol", protocol] as const]),
  ];
}

const LAST_CHUNK = latin1Bytes("0\r\n\r\n");

function chunkOf(bytes: Uint8Array): Uint8Array {
  const size = latin1Bytes(`${bytes.byteLength.toString(16)}\r\n`);
  const chunk = new Uint8Array(size.byteLength + bytes.byteLength + 2);
  chunk.set(size, 0);
  chunk.set(bytes, size.byteLength);
  chunk.set([13, 10], size.byteLength + bytes.byteLength);
  return chunk;
}

/** The most a request's body may turn out to hold; a chunked one does not say. */
function announcedBytes(head: LoopbackRequestHead): number {
  if (head.headers.some(([name]) => name === "transfer-encoding")) {
    return REMOTE_SERVER_PAGE_MAX_BODY_BYTES;
  }
  return Number(onlyHeader(head, "content-length") ?? "0");
}

async function answer(
  socket: LoopbackSocket,
  status: number,
  headers: ReadonlyArray<RemoteServerRelayHeader>,
): Promise<void> {
  await socket.write(loopbackResponseHead(status, [...headers, ["connection", "close"]]));
  socket.end();
}

/** A sentence in place of the page, on a page that runs no script and loads nothing. */
async function refuse(socket: LoopbackSocket, refusal: PageRefusal): Promise<void> {
  const body = new TextEncoder().encode(refusalHtml(refusal.message));
  const head = loopbackResponseHead(refusal.status, [
    ...Object.entries({ ...REFUSAL_HEADERS, ...refusal.extra }),
    ["content-length", String(body.byteLength)],
    ["connection", "close"],
  ]);
  if (await socket.write(head)) await socket.write(body);
  socket.end();
}

function randomToken(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Compared whole, so how long it takes says nothing about where they differ. */
function sameSecret(presented: string, secret: string): boolean {
  if (presented.length !== secret.length) return false;
  let differs = 0;
  for (let at = 0; at < secret.length; at += 1) {
    differs |= presented.charCodeAt(at) ^ secret.charCodeAt(at);
  }
  return differs === 0;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  let hex = "";
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

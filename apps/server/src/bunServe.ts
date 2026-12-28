import { OCTANT_TLS_KEY_EXCHANGE_GROUPS } from "@octant/contracts";
import { MAX_FOLDERLESS_ATTACHMENT_BYTES } from "./folderless/folderlessAttachmentStore";
import { parseListenerRequestHost, requestUrlStaysOnHost } from "./listenerRequestHost";
import { deriveTransportFactsFromPeer } from "./remoteRequestFacts";
import type { RequestTransportFacts, Serve } from "./server";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  takeWebSocketUpgrade,
  type WebSocketLivenessOptions,
  type WebSocketPeerEvents,
  type WebSocketUpgradeAcceptance,
} from "./webSocketRelay";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const WEBSOCKET_BACKPRESSURE_LIMIT_BYTES = 2 * WEBSOCKET_RELAY_MAX_MESSAGE_BYTES;
const DEFAULT_LIVENESS_PING_INTERVAL_MS = 30_000;
const DEFAULT_LIVENESS_PONG_TIMEOUT_MS = 10_000;

interface BunRequestAddress {
  readonly address: string;
  readonly family: string;
  readonly port: number;
}

interface RelayedSocketData {
  readonly acceptance: WebSocketUpgradeAcceptance;
  events?: WebSocketPeerEvents | undefined;
  pingTimer?: ReturnType<typeof setInterval> | undefined;
  pongTimer?: ReturnType<typeof setTimeout> | undefined;
  closed?: boolean;
}

type BunServer = {
  readonly requestIP: (request: Request) => BunRequestAddress | null;
  readonly upgrade: (
    request: Request,
    options: { readonly data: RelayedSocketData; readonly headers?: HeadersInit },
  ) => boolean;
  readonly url: URL;
  readonly stop: (closeActiveConnections?: boolean) => void;
};

// Bun 1.4 honours `ecdhCurve` on `Bun.serve` TLS entries via BoringSSL even
// though `@types/bun` omits the field from `Bun.TLSOptions`.
type BunServeTlsEntry = Bun.TLSOptions & { readonly ecdhCurve: string };

export const bunServe: Serve = (options) => {
  const listenerTrust = options.listenerTrust ?? "loopback";
  const primaryTls: BunServeTlsEntry | undefined =
    options.tls === undefined
      ? undefined
      : { ...options.tls, ecdhCurve: OCTANT_TLS_KEY_EXCHANGE_GROUPS };
  const tailnetTls: BunServeTlsEntry | undefined =
    options.tailnetTls === undefined
      ? undefined
      : {
          cert: options.tailnetTls.cert,
          key: options.tailnetTls.key,
          serverName: options.tailnetTls.serverName,
          ecdhCurve: OCTANT_TLS_KEY_EXCHANGE_GROUPS,
        };
  const tls: Bun.TLSOptions | Array<Bun.TLSOptions> | undefined =
    primaryTls === undefined
      ? undefined
      : tailnetTls === undefined
        ? primaryTls
        : [primaryTls, tailnetTls];
  const server = Bun.serve<RelayedSocketData>({
    hostname: options.hostname,
    port: options.port,
    maxRequestBodySize: options.maxRequestBodySize ?? MAX_FOLDERLESS_ATTACHMENT_BYTES,
    // Bun drops a request that has had no bytes for ten seconds by default. A
    // provider check or tool verification waits on a remote endpoint and
    // answers only when it is done, so a slow listing came back to the browser
    // as ERR_EMPTY_RESPONSE while the host kept working on it. 255 seconds is
    // Bun's maximum; the endpoint's own deadlines still bound the wait.
    idleTimeout: 255,
    // Bun picks an entry by the client's SNI name; the entry without a name
    // answers every client that names no other, so the pinned certificate
    // stays the default.
    ...(tls === undefined ? {} : { tls }),
    fetch: (request, runtime: BunServer) => {
      const hostUrl = parseListenerRequestHost(
        request.headers.get("host"),
        runtime.url,
        options.hostname,
        options.tailnetTls?.serverName,
      );
      if (hostUrl === undefined) return invalidHostResponse();
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url);
      } catch {
        return invalidHostResponse();
      }
      if (!requestUrlStaysOnHost(requestUrl, hostUrl)) return invalidHostResponse();
      if (safeMethodDeclaresBody(request)) {
        return new Response("Request body too large", {
          status: 413,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      const peer = runtime.requestIP(request);
      const facts = deriveTransportFactsFromPeer({
        peerAddress: peer === null ? undefined : peer.address,
        ...(peer === null ? {} : { family: peer.family }),
        listenerTrust,
      });
      return answerOrUpgrade(request, runtime, options.fetch(request, facts));
    },
    // Only an upgrade a route accepted reaches these; every other request
    // that asks to upgrade gets the route's ordinary answer.
    websocket: {
      maxPayloadLength: WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
      backpressureLimit: WEBSOCKET_BACKPRESSURE_LIMIT_BYTES,
      closeOnBackpressureLimit: true,
      perMessageDeflate: false,
      open: (socket) => {
        const stopLiveness = () => {
          if (socket.data.pingTimer !== undefined) {
            clearInterval(socket.data.pingTimer);
            socket.data.pingTimer = undefined;
          }
          if (socket.data.pongTimer !== undefined) {
            clearTimeout(socket.data.pongTimer);
            socket.data.pongTimer = undefined;
          }
        };
        socket.data.events = socket.data.acceptance.open({
          send: (message) => {
            if (socket.data.closed === true) return;
            if (
              socket.getBufferedAmount() + message.data.byteLength >
              WEBSOCKET_BACKPRESSURE_LIMIT_BYTES
            ) {
              socket.data.closed = true;
              stopLiveness();
              socket.close(1008, "The other end is not reading.");
              return;
            }
            if (message.text) socket.sendText(TEXT_DECODER.decode(message.data));
            else socket.sendBinary(message.data);
          },
          close: (code, reason) => {
            socket.data.closed = true;
            stopLiveness();
            socket.close(code, reason);
          },
          enableLiveness: (liveness?: WebSocketLivenessOptions) => {
            if (socket.data.closed === true || socket.data.pingTimer !== undefined) return;
            const pingIntervalMs = liveness?.pingIntervalMs ?? DEFAULT_LIVENESS_PING_INTERVAL_MS;
            const pongTimeoutMs = liveness?.pongTimeoutMs ?? DEFAULT_LIVENESS_PONG_TIMEOUT_MS;
            socket.data.pingTimer = setInterval(() => {
              if (socket.data.closed === true) {
                stopLiveness();
                return;
              }
              if (socket.data.pongTimer !== undefined) return;
              socket.ping();
              socket.data.pongTimer = setTimeout(() => {
                socket.data.pongTimer = undefined;
                socket.data.closed = true;
                stopLiveness();
                socket.close(1001, "ping timeout");
              }, pongTimeoutMs);
              socket.data.pongTimer.unref?.();
            }, pingIntervalMs);
            socket.data.pingTimer.unref?.();
          },
        });
      },
      pong: (socket) => {
        if (socket.data.pongTimer !== undefined) {
          clearTimeout(socket.data.pongTimer);
          socket.data.pongTimer = undefined;
        }
      },
      message: (socket, message) => {
        socket.data.events?.message(
          typeof message === "string"
            ? { text: true, data: TEXT_ENCODER.encode(message) }
            : { text: false, data: new Uint8Array(message) },
        );
      },
      close: (socket, code, reason) => {
        socket.data.closed = true;
        if (socket.data.pingTimer !== undefined) {
          clearInterval(socket.data.pingTimer);
          socket.data.pingTimer = undefined;
        }
        if (socket.data.pongTimer !== undefined) {
          clearTimeout(socket.data.pongTimer);
          socket.data.pongTimer = undefined;
        }
        if (socket.data.events !== undefined) {
          socket.data.events.closed(code, reason);
        } else {
          socket.data.acceptance.cancel();
        }
      },
    },
  });
  return server as unknown as ReturnType<Serve>;
};

/**
 * Switch the connection when the route's answer carries an accepted upgrade;
 * otherwise send the answer as it is.
 */
async function answerOrUpgrade(
  request: Request,
  runtime: BunServer,
  answer: Response | Promise<Response>,
): Promise<Response | undefined> {
  const response = await answer;
  const acceptance = takeWebSocketUpgrade(response);
  if (acceptance === undefined) return response;
  const upgraded = runtime.upgrade(request, {
    data: { acceptance },
    ...(acceptance.protocol === undefined
      ? {}
      : { headers: { "sec-websocket-protocol": acceptance.protocol } }),
  });
  if (upgraded) return undefined;
  acceptance.cancel();
  return new Response("Bad WebSocket handshake", { status: 400 });
}

function invalidHostResponse(): Response {
  return new Response("Invalid Host header", {
    status: 400,
    headers: {
      connection: "close",
      "content-type": "text/plain; charset=utf-8",
    },
  });
}

function safeMethodDeclaresBody(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const contentLength = request.headers.get("content-length");
  const hasPositiveContentLength =
    contentLength !== null && /^\d+$/.test(contentLength) && BigInt(contentLength) > 0n;
  return hasPositiveContentLength || request.headers.has("transfer-encoding");
}

export type { RequestTransportFacts };

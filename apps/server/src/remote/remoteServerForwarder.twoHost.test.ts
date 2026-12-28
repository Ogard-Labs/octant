// Two computers in one process: the host is the real private-listener gateway
// with its grant service and relay, serving a real dev server on this
// machine's loopback; the client is a paired device's own pieces, the
// connection that mints its proxy session, the proxy client that holds its
// grants and signs, and the forwarder that a page reaches: the desktop's, or
// the phone's.
// The host's listener is called in memory with synthetic transport facts, as
// the gateway's own suites do; the page and the dev server speak real HTTP. A
// WebSocket the host accepts is finished over a loopback socket pair the way
// the listener's transport finishes one, so the page's frames cross the
// forwarder, the host's relay, and the dev server as real bytes.

import { createHash, generateKeyPairSync, randomUUID, sign as cryptoSign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import {
  connect as connectTcp,
  createServer as createTcpServer,
  type AddressInfo,
  type Socket,
} from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeEventActor,
  decodeWindowId,
  decodeThreadId,
  decodeLocalServerPort,
  decodeRemoteServerGrantId,
  type ThreadWithCheckout,
  type RemoteServerGrantSource,
} from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { createRemoteConnection } from "@octant/client-runtime";
import { createRemoteServerProxyClient } from "@octant/client-runtime/remote-server-proxy-client";
import {
  createRemoteServerForwarder,
  type RemoteServerForwarder,
} from "@octant/client-runtime/remote-server-forwarder";
import {
  openMobileSiteForwarder,
  type MobileSiteEnd,
} from "@octant/client-runtime/mobile-site-forwarder";
import { nodeLoopbackPort } from "../../../../packages/client-runtime/src/loopbackSocket.test-support";
import type { LocalListenerHolding } from "../localServers/localListenerPort";
import type { RemoteServerGrantTarget } from "../localServers/localServerService";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { readOpenRemoteServerGrants } from "../persistence/remoteServerGrantProjection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import type { RequestTransportFacts, Serve } from "../server";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  WebSocketEndpoint,
  newWebSocketKey,
  takeWebSocketUpgrade,
  webSocketAcceptFor,
  type WebSocketMessage,
} from "../webSocketRelay";
import { createRemoteGateway, type RemoteGateway } from "./remoteGateway";
import { RemoteServerGrantService } from "./remoteServerGrantService";

const capturedLifecycles: import("./pairingDeviceLifecycleService").PairingDeviceLifecycleService[] =
  [];
vi.mock("./pairingDeviceLifecycleService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pairingDeviceLifecycleService")>();
  const Real = actual.PairingDeviceLifecycleService;
  return {
    ...actual,
    PairingDeviceLifecycleService: class extends Real {
      constructor(options: ConstructorParameters<typeof Real>[0]) {
        super(options);
        capturedLifecycles.push(this);
      }
    },
  };
});

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const nowMs = Date.parse("2026-10-15T09:00:00.000Z");
const nowIso = new Date(nowMs).toISOString();
const HOSTNAME = "192.168.1.20";
const PORT = 9443;
const ORIGIN = `https://${HOSTNAME}:${PORT}`;
const threadId = decodeThreadId("77777777-7777-4777-8777-777777777777");
const OWNED = `lsn_${"0".repeat(31)}1`;
const NOT_OWNED = `lsn_${"0".repeat(31)}2`;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  capturedLifecycles.length = 0;
});

interface DevRequest {
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
}

/** Connections that switched to WebSocket, which closing a server does not reach. */
const switchedSockets: Socket[] = [];
afterEach(() => {
  for (const socket of switchedSockets.splice(0)) socket.destroy();
});

async function startDevServer(): Promise<{
  readonly port: number;
  readonly seen: DevRequest[];
  readonly upgrades: DevRequest[];
}> {
  const seen: DevRequest[] = [];
  const upgrades: DevRequest[] = [];
  const server: Server = createHttpServer((request, response) => {
    seen.push({ url: request.url ?? "", headers: request.headers });
    response.writeHead(200, {
      "content-type": "text/html",
      "set-cookie": "sid=1; Domain=localhost; Path=/",
    });
    response.end("<h1>the dev server's page</h1>");
  });
  // A hot-reload endpoint that echoes every message back.
  server.on("upgrade", (request, socket: Socket, head: Buffer) => {
    upgrades.push({ url: request.url ?? "", headers: request.headers });
    switchedSockets.push(socket);
    const key = request.headers["sec-websocket-key"];
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${webSocketAcceptFor(typeof key === "string" ? key : "")}`,
      ].join("\r\n") + "\r\n\r\n",
    );
    const endpoint = new WebSocketEndpoint(socket, "server", WEBSOCKET_RELAY_MAX_MESSAGE_BYTES);
    endpoint.start({ message: (message) => endpoint.send(message), closed: () => undefined }, head);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return { port: (server.address() as AddressInfo).port, seen, upgrades };
}

/** Two ends of one loopback TCP connection. */
async function socketPair(): Promise<readonly [Socket, Socket]> {
  const server = createTcpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const accepted = new Promise<Socket>((resolve) => server.once("connection", resolve));
  const near = connectTcp((server.address() as AddressInfo).port, "127.0.0.1");
  await new Promise<void>((resolve) => near.once("connect", () => resolve()));
  const far = await accepted;
  server.close();
  switchedSockets.push(near, far);
  return [near, far];
}

function makeSigning() {
  const hostKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const hostPublicDer = hostKeys.publicKey.export({ format: "der", type: "spki" });
  return {
    hostKeyFingerprint: createHash("sha256").update(hostPublicDer).digest("hex"),
    hostPublicKey: hostPublicDer.toString("base64url"),
    signHostPayload: (payload: string) =>
      cryptoSign("sha256", Buffer.from(payload, "utf8"), {
        key: hostKeys.privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
  };
}

/** The host computer: its gateway, the listing it re-observes, and whether the port is still held. */
async function startHost(
  devPort: number,
  options: {
    readonly serverProjectPreviews?: ConstructorParameters<
      typeof RemoteServerGrantService
    >[0]["serverProjectPreviews"];
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-two-host-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const connection = openSqlite(join(directory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => nowIso);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => nowIso,
  });
  journal.append({
    aggregate: { aggregateType: "remote-host", aggregateId: hostId },
    expectedVersion: 0,
    events: [
      {
        eventId: "55555555-5555-4555-8555-555555555555",
        eventName: "remote.host-identity-initialized@1",
        eventVersion: 1,
        correlationId: "44444444-4444-4444-8444-444444444444",
        actor: { kind: "system", actorId: "33333333-3333-4333-8333-333333333333" },
        occurredAt: nowIso,
        payload: {
          hostId,
          displayName: "Studio Mac",
          hostKeyFingerprint: "a".repeat(64),
          keyGeneration: 1,
          createdAt: nowIso,
        },
      },
    ],
  });
  const endpoint = {
    url: `http://127.0.0.1:${String(devPort)}/`,
    port: devPort,
    pid: 4001,
    processName: "node",
  };
  const targets = new Map<string, RemoteServerGrantTarget>([
    [
      OWNED,
      { status: "listed", ownership: "octant-owned", health: "listening", threadId, endpoint },
    ],
    [
      NOT_OWNED,
      { status: "listed", ownership: "leftover", health: "listening", threadId, endpoint },
    ],
  ]);
  const holding: { value: LocalListenerHolding } = { value: "held" };
  const threads = new Map<string, Pick<ThreadWithCheckout, "lifecycle" | "executionPolicy">>([
    [String(threadId), { lifecycle: "active", executionPolicy: "approval-gated" }],
  ]);
  const grants = new RemoteServerGrantService({
    observeTarget: async (_scope, source) =>
      targets.get(String(source.listenerId)) ?? { status: "not-listed" },
    canOpenThread: async () => true,
    readThread: (id) => threads.get(String(id)),
    readOpenGrants: () => readOpenRemoteServerGrants(connection),
    confirmEndpoint: async () => holding.value,
    areCheckoutThreadsEnabled: () => true,
    journal,
    hostActor: decodeEventActor({
      kind: "system",
      actorId: "33333333-3333-4333-8333-333333333333",
    }),
    uuid: randomUUID,
    clock: () => nowIso,
    ...(options.serverProjectPreviews === undefined
      ? {}
      : { serverProjectPreviews: options.serverProjectPreviews }),
  });
  let captured:
    | ((request: Request, facts?: RequestTransportFacts) => Promise<Response>)
    | undefined;
  const serve: Serve = (options) => {
    captured = options.fetch as typeof captured;
    return { url: new URL(`https://${options.hostname}:${options.port}`), stop: async () => {} };
  };
  const signing = makeSigning();
  let counter = 0;
  const before = capturedLifecycles.length;
  const gateway: RemoteGateway = createRemoteGateway({
    connection,
    journal,
    hostId,
    displayName: "Studio Mac",
    serverBuildVersion: "0.1.0",
    signing,
    webAssets: () => Promise.resolve(new Response("<title>Octant</title>")),
    productDispatch: async () => Response.json({ ok: true }),
    remoteServerGrants: {
      open: (input) =>
        grants.open({
          principal: {
            kind: "remote-device",
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
          },
          scopeId: decodeWindowId(String(input.principal.deviceId)),
          request: input.grantRequest,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      relay: (input) =>
        grants.relay({
          principal: {
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
            origin: input.principal.origin,
            ...(input.principal.admittedBy === undefined
              ? {}
              : { admittedBy: input.principal.admittedBy }),
          },
          scopeId: decodeWindowId(String(input.principal.deviceId)),
          grantId: input.grantId,
          method: input.method,
          pathQuery: input.pathQuery,
          headers: input.headers,
          body: input.body,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      relayUpgrade: (input) =>
        grants.relayUpgrade({
          principal: {
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
            origin: input.principal.origin,
            ...(input.principal.admittedBy === undefined
              ? {}
              : { admittedBy: input.principal.admittedBy }),
          },
          scopeId: decodeWindowId(String(input.principal.deviceId)),
          grantId: input.grantId,
          pathQuery: input.pathQuery,
          headers: input.headers,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      holdsOpenSockets: (digest) => grants.holdsOpenSockets(digest),
      closeSession: (digest, reason) => grants.closeSession(digest, reason),
    },
    serve,
    now: () => nowMs,
    uuid: () => `22222222-2222-4222-8222-${String(++counter).padStart(12, "0")}`,
    clock: () => nowIso,
    config: {
      listener: {
        hostname: HOSTNAME,
        port: PORT,
        origin: ORIGIN,
        tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
      },
    },
  });
  const lifecycle = capturedLifecycles[capturedLifecycles.length - 1];
  if (lifecycle === undefined || capturedLifecycles.length === before) {
    throw new Error("Gateway did not construct a pairing lifecycle.");
  }
  await gateway.start();
  const listener = captured;
  if (listener === undefined) throw new Error("Gateway did not capture its listener.");
  const facts: RequestTransportFacts = {
    listenerTrust: "remote",
    sourceClass: "lan-private",
    sourceKey: "client-computer",
  };
  /** The host's private listener as the client's network reaches it. */
  const fetch: typeof globalThis.fetch = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      const headers = new Headers(request.headers);
      headers.set("host", `${HOSTNAME}:${PORT}`);
      return listener(new Request(request, { headers }), facts);
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  return { gateway, lifecycle, signing, fetch, holding };
}

/** A device paired with the host: its key, its connection and its proxy client. */
async function pairDevice(host: Awaited<ReturnType<typeof startHost>>) {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicDer = keys.publicKey.export({ format: "der", type: "spki" });
  const publicPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
  const fingerprint = createHash("sha256").update(publicDer).digest("hex");
  const sign = async (payload: string) =>
    cryptoSign("sha256", Buffer.from(payload), {
      key: keys.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");

  const hello = (await (await host.fetch(`${ORIGIN}/api/remote/hello`)).json()) as {
    readonly nonce: string;
  };
  const ticket = host.lifecycle.createTicket({ sourceClass: "lan-private" });
  const claim = await host.fetch(`${ORIGIN}/api/remote/pairing`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ticketId: ticket.ticketId,
      ticketProof: ticket.ticketProof,
      hostHelloNonce: hello.nonce,
      devicePublicKey: publicPem,
      deviceKeyFingerprint: fingerprint,
      deviceLabel: "Laptop",
      origin: ORIGIN,
      clientHello: {
        webBuildVersion: "0.1.0",
        supportedProtocolRange: { min: 1, max: 1 },
        browserCapabilities: ["webcrypto"],
      },
    }),
  });
  expect(claim.status).toBe(200);
  const approved = host.lifecycle.approveTicket({ ticketId: ticket.ticketId });
  const deviceId = approved.device.deviceId;

  const connection = createRemoteConnection({
    origin: ORIGIN,
    webBuildVersion: "0.1.0",
    fetch: host.fetch,
    deviceKey: {
      loadOrCreate: async () => ({ publicKeyPem: publicPem, fingerprint }),
      current: async () => ({ publicKeyPem: publicPem, fingerprint }),
      sign,
      clear: async () => undefined,
    },
    knownDevice: {
      hostId,
      deviceId,
      credentialGeneration: 1,
      hostKeyFingerprint: host.signing.hostKeyFingerprint,
    },
    now: () => nowMs,
  });
  const proxy = createRemoteServerProxyClient({
    hostName: "Studio Mac",
    fetch: host.fetch,
    issueSession: () => connection.issueServerProxySession(),
    sign,
    now: () => nowMs,
  });
  /** A proxied request as the device sends it to the host. */
  const send = (request: {
    readonly method: string;
    readonly pathQuery: string;
    readonly headers: ReadonlyArray<readonly [string, string]>;
    readonly body: Uint8Array | undefined;
    readonly signal: AbortSignal;
  }) =>
    host.fetch(`${ORIGIN}${request.pathQuery}`, {
      method: request.method,
      headers: request.headers.map(([name, value]): [string, string] => [name, value]),
      ...(request.body === undefined ? {} : { body: request.body.slice() }),
      signal: request.signal,
    });
  // What the listener's transport does with an accepted upgrade: answer 101
  // for the request's key and frame the connection as the server end.
  const upgrade = async (pathQuery: string, headers: ReadonlyArray<readonly [string, string]>) => {
    const response = await host.fetch(`${ORIGIN}${pathQuery}`, {
      method: "GET",
      headers: headers.map(([name, value]): [string, string] => [name, value]),
    });
    const acceptance = takeWebSocketUpgrade(response);
    if (acceptance === undefined) return { status: "answered", response } as const;
    const key = new Map(headers).get("sec-websocket-key") ?? "";
    const [near, far] = await socketPair();
    const endpoint = new WebSocketEndpoint(far, "server", WEBSOCKET_RELAY_MAX_MESSAGE_BYTES);
    endpoint.start(acceptance.open(endpoint), new Uint8Array());
    return {
      status: "switched",
      headers: [
        ["upgrade", "websocket"],
        ["connection", "Upgrade"],
        ["sec-websocket-accept", webSocketAcceptFor(key)],
        ...(acceptance.protocol === undefined
          ? []
          : [["sec-websocket-protocol", acceptance.protocol] as const]),
      ] as ReadonlyArray<readonly [string, string]>,
      socket: near,
    } as const;
  };
  return { deviceId, proxy, send, upgrade };
}

/** The client computer: a paired device, and the forwarder its pages reach. */
async function startClient(host: Awaited<ReturnType<typeof startHost>>) {
  const { deviceId, proxy, send, upgrade } = await pairDevice(host);
  const forwarder: RemoteServerForwarder = createRemoteServerForwarder({
    ports: { first: 40_000 + Math.floor(Math.random() * 20_000), count: 10 },
    addresses: ["127.0.0.1"],
    sign: async (request) => {
      const signing = await proxy.signRelayRequest(request);
      return signing.status === "signed" ? signing : { status: "refused", reason: "refused" };
    },
    sendToHost: (_target, request) => send(request),
    upgradeToHost: async (_target, request) => {
      const answer = await upgrade(request.pathQuery, request.headers);
      return answer.status === "switched" ? { ...answer, head: new Uint8Array() } : answer;
    },
  });
  const started = await forwarder.start();
  if (started.status !== "listening") throw new Error("Forwarder did not start.");
  cleanups.push(() => forwarder.stop());
  return { deviceId, proxy, forwarder, port: started.port };
}

/** The phone: a paired device showing one granted server through a port of its own. */
async function openOnPhone(host: Awaited<ReturnType<typeof startHost>>) {
  const { deviceId, proxy, send, upgrade } = await pairDevice(host);
  const opening = await proxy.openGrant(threadServer(OWNED));
  if (opening.status !== "opened") throw new Error(`refused: ${opening.reason}`);
  const ended: MobileSiteEnd[] = [];
  const { listen } = nodeLoopbackPort();
  const forwarder = await openMobileSiteForwarder({
    grant: { grantId: String(opening.grant.grantId), port: opening.grant.port },
    listenerOrigin: ORIGIN,
    listen,
    sign: proxy.signRelayRequest,
    sendToHost: send,
    upgradeToHost: async (pathQuery, headers) => {
      const answer = await upgrade(pathQuery, headers);
      if (answer.status === "answered") return answer;
      const { socket } = answer;
      const chunks = socket.iterator({ destroyOnReturn: false });
      return {
        ...answer,
        socket: {
          read: async () => {
            const next = await chunks.next().catch(() => undefined);
            return next === undefined || next.done === true
              ? undefined
              : new Uint8Array(next.value as Buffer);
          },
          write: (bytes) =>
            new Promise((resolve) => socket.write(bytes, (error) => resolve(error == null))),
          close: () => socket.destroy(),
        },
      };
    },
    copy: {
      notOpened: "not opened",
      unreadable: "unreadable",
      otherSite: "other site",
      serviceWorker: "no worker",
      download: "no download",
      uploadTooLarge: "too large",
      busy: "busy",
      unreachable: "unreachable",
      serverSilent: "silent",
      ended: {
        "server-stopped": "The server stopped.",
        "access-ended": "Access ended.",
        "port-closed": "Port closed.",
      },
    },
    onEnded: (reason) => ended.push(reason),
  });
  if (forwarder === undefined) throw new Error("The phone opened no port.");
  cleanups.push(() => forwarder.stop());
  const entered = await fetch(forwarder.entryUrl("/about?tab=1"), { redirect: "manual" });
  expect(entered.status).toBe(303);
  const cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return { deviceId, proxy, forwarder, cookie, ended };
}

const threadServer = (listenerId: string) =>
  ({
    surface: "local-servers",
    threadId,
    projectId: "88888888-8888-4888-8888-888888888888",
    listenerId,
  }) as unknown as RemoteServerGrantSource;

function pageGet(
  port: number,
  host: string,
  access: string,
  path = "/",
): Promise<{
  readonly status: number;
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
}> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        headers: { host, "x-octant-page-access": access, "sec-fetch-site": "none" },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: response.headers,
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

type PageSocket =
  | {
      readonly status: 101;
      readonly send: (text: string) => void;
      readonly next: () => Promise<string>;
      /** Resolves with the close code once the connection ends. */
      readonly closed: Promise<number>;
    }
  | { readonly status: number };

/** A page's WebSocket to the forwarder, as a browser opens one on the page's own name. */
function pageSocket(
  port: number,
  host: string,
  /** The desktop page's secret, or the headers a phone's page sends instead. */
  access: string | Readonly<Record<string, string>> | undefined,
  path = "/hmr",
): Promise<PageSocket> {
  const key = newWebSocketKey();
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: "127.0.0.1",
      port,
      path,
      headers: {
        host,
        origin: `http://${host}`,
        "sec-fetch-site": "same-origin",
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": key,
        "sec-websocket-version": "13",
        ...(typeof access === "string" ? { "x-octant-page-access": access } : access),
      },
    });
    request.on("response", (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0 });
    });
    request.on("upgrade", (response, socket: Socket, head: Buffer) => {
      switchedSockets.push(socket);
      expect(response.headers["sec-websocket-accept"]).toBe(webSocketAcceptFor(key));
      const received: string[] = [];
      const waiting: Array<(text: string) => void> = [];
      let close: (code: number) => void = () => undefined;
      const closed = new Promise<number>((done) => {
        close = done;
      });
      const endpoint = new WebSocketEndpoint(socket, "client", WEBSOCKET_RELAY_MAX_MESSAGE_BYTES);
      endpoint.start(
        {
          message: (message: WebSocketMessage) => {
            const text = new TextDecoder().decode(message.data);
            const reader = waiting.shift();
            if (reader === undefined) received.push(text);
            else reader(text);
          },
          closed: (code) => close(code),
        },
        head,
      );
      resolve({
        status: 101,
        send: (text) => endpoint.send({ text: true, data: new TextEncoder().encode(text) }),
        next: () => {
          const ready = received.shift();
          return ready === undefined
            ? new Promise<string>((done) => waiting.push(done))
            : Promise.resolve(ready);
        },
        closed,
      });
    });
    request.on("error", reject);
    request.end();
  });
}

function opened(socket: PageSocket): Extract<PageSocket, { readonly status: 101 }> {
  if (!("send" in socket)) throw new Error(`upgrade answered ${String(socket.status)}`);
  return socket;
}

const runningService = (listenerId: string) =>
  ({ surface: "running-services", listenerId }) as RemoteServerGrantSource;

async function openPage(client: Awaited<ReturnType<typeof startClient>>, listenerId = OWNED) {
  const opening = await client.proxy.openGrant(runningService(listenerId));
  if (opening.status !== "opened") throw new Error(`refused: ${opening.reason}`);
  const page = client.forwarder.open({
    hostId: String(hostId),
    hostName: "Studio Mac",
    listenerOrigin: ORIGIN,
    grant: opening.grant,
  });
  return {
    host: new URL(page.pageOrigin).host,
    access: client.forwarder.accessFor(page.pageOrigin) ?? "",
  };
}

describe("opening a dev server on another paired computer", () => {
  it("shows the host's Octant-owned dev server on this computer through its grant", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);

    const page = await pageGet(client.port, pageHost, access, "/about?tab=1");
    expect(page.status).toBe(200);
    expect(page.body).toBe("<h1>the dev server's page</h1>");
    expect(page.headers["set-cookie"]).toEqual(["sid=1; Path=/"]);
    expect(dev.seen).toHaveLength(1);
    expect(dev.seen[0]?.url).toBe("/about?tab=1");
    expect(dev.seen[0]?.headers.host).toBe(`localhost:${String(dev.port)}`);
    expect(dev.seen[0]?.headers.cookie).toBeUndefined();
    expect(
      Object.keys(dev.seen[0]?.headers ?? {}).some((name) => name.startsWith("x-octant-")),
    ).toBe(false);
  });

  it("refuses a server Octant does not own with the host's reason", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    expect(await client.proxy.openGrant(runningService(NOT_OWNED))).toMatchObject({
      status: "refused",
      reason: "not-octant-owned",
    });
    expect(dev.seen).toEqual([]);
  });

  it("carries no authority without a grant: a page for a grant it never got is refused before the host", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const page = client.forwarder.open({
      hostId: String(hostId),
      hostName: "Studio Mac",
      listenerOrigin: ORIGIN,
      grant: {
        grantId: decodeRemoteServerGrantId(`rsg_${"ef".repeat(32)}`),
        threadId,
        port: decodeLocalServerPort(dev.port),
      },
    });
    const answer = await pageGet(
      client.port,
      new URL(page.pageOrigin).host,
      client.forwarder.accessFor(page.pageOrigin) ?? "",
    );
    expect(answer.status).toBe(503);
    expect(dev.seen).toEqual([]);
  });

  it("says the server stopped once the host closes the grant", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);
    host.holding.value = "stopped";
    const answer = await pageGet(client.port, pageHost, access);
    expect(answer.status).toBe(410);
    expect(answer.body).toContain(`The server on port ${String(dev.port)} stopped or changed.`);
    expect(dev.seen).toEqual([]);
  });

  it("refuses with a reason after the host revokes this computer", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);
    host.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: client.deviceId });
    const answer = await pageGet(client.port, pageHost, access);
    expect(answer.status).toBe(403);
    expect(dev.seen).toEqual([]);
    expect(await client.proxy.openGrant(runningService(OWNED))).toMatchObject({
      status: "refused",
      reason: "device-revoked",
    });
  });
});

describe("live reload from a dev server on another paired computer", () => {
  it("echoes a page's WebSocket through the forwarder, the host's relay, and the dev server", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);

    const socket = opened(await pageSocket(client.port, pageHost, access, "/hmr?token=1"));
    socket.send("reload?");
    expect(await socket.next()).toBe("reload?");
    socket.send("again");
    expect(await socket.next()).toBe("again");
    expect(dev.upgrades).toHaveLength(1);
    expect(dev.upgrades[0]?.url).toBe("/hmr?token=1");
    expect(dev.upgrades[0]?.headers.host).toBe(`localhost:${String(dev.port)}`);
    expect(
      Object.keys(dev.upgrades[0]?.headers ?? {}).some((name) => name.startsWith("x-octant-")),
    ).toBe(false);
  });

  it("refuses an upgrade without the page's secret before it reaches the host", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost } = await openPage(client);
    expect((await pageSocket(client.port, pageHost, undefined)).status).toBe(403);
    expect((await pageSocket(client.port, pageHost, "not-the-secret")).status).toBe(403);
    expect(dev.upgrades).toEqual([]);
  });

  it("refuses an upgrade for a grant this computer never got", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const page = client.forwarder.open({
      hostId: String(hostId),
      hostName: "Studio Mac",
      listenerOrigin: ORIGIN,
      grant: {
        grantId: decodeRemoteServerGrantId(`rsg_${"ef".repeat(32)}`),
        threadId,
        port: decodeLocalServerPort(dev.port),
      },
    });
    const answer = await pageSocket(
      client.port,
      new URL(page.pageOrigin).host,
      client.forwarder.accessFor(page.pageOrigin),
    );
    expect(answer.status).toBe(503);
    expect(dev.upgrades).toEqual([]);
  });

  it("refuses an upgrade once the host closes the grant", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);
    host.holding.value = "stopped";
    expect((await pageSocket(client.port, pageHost, access)).status).toBe(410);
    expect(dev.upgrades).toEqual([]);
  });

  it("refuses an upgrade after the host revokes this computer, and closes the one already open", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);
    const socket = opened(await pageSocket(client.port, pageHost, access));
    socket.send("before");
    expect(await socket.next()).toBe("before");

    host.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: client.deviceId });
    expect(await socket.closed).toBe(1008);
    expect((await pageSocket(client.port, pageHost, access)).status).toBe(403);
    expect(dev.upgrades).toHaveLength(1);
  });

  it("closes a page's open WebSocket when Octant stops serving the page", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const client = await startClient(host);
    const { host: pageHost, access } = await openPage(client);
    const socket = opened(await pageSocket(client.port, pageHost, access));
    socket.send("before");
    expect(await socket.next()).toBe("before");

    client.forwarder.closeHost(String(hostId));
    expect(await socket.closed).toBe(1006);
  });

  it("relays a server Project preview end-to-end through the signed forwarder for documents, subresources, and WebSockets while refusing unsigned direct links", async () => {
    const dev = await startDevServer();
    const previewGrantId = decodeRemoteServerGrantId(`rsg_${"ab".repeat(32)}`);
    let previewDeviceId = "";
    const host = await startHost(dev.port, {
      serverProjectPreviews: {
        hasRelayGrant: (id) => id === String(previewGrantId),
        openRelayStream: (id, caller) => {
          if (
            id !== String(previewGrantId) ||
            caller.admittedBy !== "host-person" ||
            caller.deviceId !== previewDeviceId ||
            caller.credentialGeneration !== 1
          ) {
            return { kind: "refused", reason: "grant-closed" };
          }
          const socket = connectTcp(dev.port, "127.0.0.1");
          return {
            kind: "opened",
            port: dev.port,
            stream: socket,
            onActivity: () => undefined,
          };
        },
      },
    });
    const client = await startClient(host);
    previewDeviceId = client.deviceId;

    // A raw unsigned browser GET to /api/server-proxy/<grantId>/ (e.g. a plain link) is refused 401.
    const unsigned = await host.fetch(
      new Request(`${ORIGIN}/api/server-proxy/${String(previewGrantId)}/`),
    );
    expect(unsigned.status).toBe(401);

    // Adopting the preview grant in RemoteServerProxyClient + opening via RemoteServerForwarder
    // signs every document navigation, subresource, and WebSocket upgrade with the proxy session.
    expect(await client.proxy.adoptGrant(String(previewGrantId))).toEqual({ status: "adopted" });
    const page = client.forwarder.open({
      hostId: String(hostId),
      hostName: "Studio Mac",
      listenerOrigin: ORIGIN,
      grant: {
        grantId: previewGrantId,
        threadId,
        port: decodeLocalServerPort(dev.port),
      },
    });
    const pageHost = new URL(page.pageOrigin).host;
    const access = client.forwarder.accessFor(page.pageOrigin);
    if (access === undefined) throw new Error("Expected forwarder access token.");

    const doc = await pageGet(client.port, pageHost, access, "/");
    expect(doc.status).toBe(200);
    const asset = await pageGet(client.port, pageHost, access, "/app.js");
    expect(asset.status).toBe(200);

    const socket = opened(await pageSocket(client.port, pageHost, access, "/hmr?preview=1"));
    socket.send("ping-preview");
    expect(await socket.next()).toBe("ping-preview");

    // Revoking the device cuts the active preview WebSocket and refuses further navigation.
    host.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: client.deviceId });
    expect(await socket.closed).toBe(1008);
    expect((await pageGet(client.port, pageHost, access, "/")).status).toBe(403);
  });
});

describe("opening a paired computer's dev server on the phone", () => {
  it("shows the page to the view that opened it, and hands nothing of the phone's to the server", async () => {
    const dev = await startDevServer();
    const phone = await openOnPhone(await startHost(dev.port));

    const page = await fetch(`${phone.forwarder.pageOrigin}/about?tab=1`, {
      headers: { cookie: `${phone.cookie}; theme=dark` },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<h1>the dev server's page</h1>");
    expect(page.headers.get("set-cookie")).toBe("sid=1; Path=/");
    expect(dev.seen).toHaveLength(1);
    expect(dev.seen[0]?.url).toBe("/about?tab=1");
    expect(dev.seen[0]?.headers.host).toBe(`localhost:${String(dev.port)}`);
    expect(dev.seen[0]?.headers.cookie).toBe("theme=dark");
    expect(
      Object.keys(dev.seen[0]?.headers ?? {}).some((name) => name.startsWith("x-octant-")),
    ).toBe(false);
  });

  it("answers another app on the phone nothing of the page, and asks the host for nothing", async () => {
    const dev = await startDevServer();
    const phone = await openOnPhone(await startHost(dev.port));
    for (const cookie of [undefined, "octant-page-access=guess"]) {
      const answer = await fetch(`${phone.forwarder.pageOrigin}/`, {
        headers: cookie === undefined ? {} : { cookie },
      });
      expect(answer.status).toBe(403);
      expect(await answer.text()).not.toContain("dev server's page");
    }
    expect(dev.seen).toEqual([]);
  });

  it("carries the page's live reload both ways, and only with the page's cookie", async () => {
    const dev = await startDevServer();
    const phone = await openOnPhone(await startHost(dev.port));
    const { host, port } = new URL(phone.forwarder.pageOrigin);
    const refused = await pageSocket(Number(port), host, { cookie: "octant-page-access=guess" });
    expect(refused.status).toBe(403);
    expect(dev.upgrades).toEqual([]);

    const socket = opened(await pageSocket(Number(port), host, { cookie: phone.cookie }));
    socket.send("reload?");
    expect(await socket.next()).toBe("reload?");
    phone.forwarder.stop();
    expect(await socket.closed).toBe(1006);
    await expect(fetch(`${phone.forwarder.pageOrigin}/`)).rejects.toThrow();
  });

  it("ends the page once the host closes the grant", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const phone = await openOnPhone(host);
    host.holding.value = "stopped";
    const answer = await fetch(`${phone.forwarder.pageOrigin}/`, {
      headers: { cookie: phone.cookie },
    });
    expect(answer.status).toBe(410);
    expect(await answer.text()).toContain("The server stopped.");
    await vi.waitFor(() => expect(phone.ended).toEqual(["server-stopped"]));
  });

  it("ends the page and refuses a new one after the host revokes the phone", async () => {
    const dev = await startDevServer();
    const host = await startHost(dev.port);
    const phone = await openOnPhone(host);
    host.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: phone.deviceId });
    const answer = await fetch(`${phone.forwarder.pageOrigin}/`, {
      headers: { cookie: phone.cookie },
    });
    expect(answer.status).toBe(410);
    await vi.waitFor(() => expect(phone.ended).toEqual(["access-ended"]));
    expect(await phone.proxy.openGrant(threadServer(OWNED))).toMatchObject({
      status: "refused",
      reason: "device-revoked",
    });
    expect(dev.seen).toEqual([]);
  });

  it("is refused a server Octant does not own", async () => {
    const dev = await startDevServer();
    const { proxy } = await pairDevice(await startHost(dev.port));
    expect(await proxy.openGrant(threadServer(NOT_OWNED))).toMatchObject({
      status: "refused",
      reason: "not-octant-owned",
    });
  });
});

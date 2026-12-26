import { createHash, sign, X509Certificate } from "node:crypto";
import { Schema, Struct } from "effect";
import { ListenerKeyTransition, RELAY_OPENED_MESSAGE } from "@octant/contracts";
import {
  LISTENER_KEY_TRANSITION_HEADER,
  LISTENER_KEY_TRANSITION_WINDOW_MS,
  listenerKeyTransitionPayload,
} from "@octant/domain";
import { readdirSync, readFileSync } from "node:fs";
import { connect as connectTcp, createServer as createTcpServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createTlsServer } from "node:tls";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  connectListener,
  createRelayedListenerFetch,
  testOnlyListenerTls,
  type ListenerConnection,
  type ListenerConnectionOptions,
} from "./remoteListenerTlsNode";
import {
  EXPIRED_SELF_MADE_CERT,
  PLATFORM_TRUSTED_CERT,
  PLATFORM_TRUSTED_KEY,
  SELF_MADE_CERT,
  SELF_MADE_KEY,
  TEST_PLATFORM_ROOT,
} from "./remoteListenerTlsNode.test-certs";
import {
  listenerPinFromSha256,
  ListenerTrustRefused,
  ListenerUnreachable,
  type ListenerOriginTrust,
} from "./remoteListenerTrust";

const HOSTNAME = "listener.octant.test";
const NOW = Date.parse("2026-10-15T12:00:00.000Z");
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function pinOf(certificatePem: string): string {
  const spki = new X509Certificate(certificatePem).publicKey.export({
    type: "spki",
    format: "der",
  });
  return listenerPinFromSha256(createHash("sha256").update(spki).digest());
}

const SELF_MADE_PIN = pinOf(SELF_MADE_CERT);
const PLATFORM_TRUSTED_PIN = pinOf(PLATFORM_TRUSTED_CERT);
const pinned = (pin: string): ListenerOriginTrust => ({ current: { kind: "pinned", pin } });
const platform: ListenerOriginTrust = { current: { kind: "platform" } };

/** A TLS listener on loopback that records every byte that reaches it, before and after TLS. */
async function startListener(certificate: {
  readonly cert: string;
  readonly key: string;
  readonly maxVersion?: "TLSv1.2";
  readonly ecdhCurve?: string;
}) {
  const rawBytes: number[] = [];
  const requestBytes: Buffer[] = [];
  const closedConnections: Array<Promise<void>> = [];
  const openSockets = new Set<Socket>();
  const serverNames: string[] = [];
  // The callback runs only for a client that sends a server name.
  const server = createTlsServer(
    {
      ...certificate,
      SNICallback: (name, done) => {
        serverNames.push(name);
        done(null);
      },
    },
    (socket) => {
      socket.on("data", (chunk: Buffer) => requestBytes.push(chunk));
      socket.on("error", () => undefined);
    },
  );
  server.on("connection", (raw: Socket) => {
    openSockets.add(raw);
    closedConnections.push(
      new Promise((resolve) =>
        raw.once("close", () => {
          openSockets.delete(raw);
          resolve();
        }),
      ),
    );
    raw.on("data", (chunk: Buffer) => rawBytes.push(chunk.byteLength));
  });
  server.on("tlsClientError", () => undefined);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No listener port.");
  closers.push(
    () =>
      new Promise((resolve) => {
        for (const socket of openSockets) socket.destroy();
        server.close(() => resolve());
      }),
  );
  return {
    port: address.port,
    rawByteCount: () => rawBytes.reduce((sum, count) => sum + count, 0),
    requestText: () => Buffer.concat(requestBytes).toString("utf8"),
    serverNames: () => [...serverNames],
    allClosed: () => Promise.all(closedConnections),
  };
}

function dialLoopback(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host: "127.0.0.1", port });
    socket.once("error", reject);
    socket.once("connect", () => resolve(socket));
  });
}

async function secureOverLoopback(
  port: number,
  trust: ListenerOriginTrust,
  overrides: {
    readonly now?: () => number;
    readonly handshakeTimeoutMs?: number;
    readonly hostname?: string;
  } = {},
): Promise<ListenerConnection> {
  return testOnlyListenerTls.secureListenerSocket({
    socket: await dialLoopback(port),
    hostname: overrides.hostname ?? HOSTNAME,
    trust,
    now: overrides.now ?? (() => NOW),
    handshakeTimeoutMs: overrides.handshakeTimeoutMs ?? 5_000,
    platformRoots: [TEST_PLATFORM_ROOT],
  });
}

/** Connects through replaced name resolution and dialling, as only tests may. */
function connectOver(
  options: ListenerConnectionOptions,
  network: {
    readonly resolve?: (hostname: string) => Promise<ReadonlyArray<string>>;
    readonly dial: (address: string, port: number) => Promise<Socket>;
  },
): Promise<ListenerConnection> {
  return testOnlyListenerTls.connectListenerOver(options, {
    resolve: network.resolve ?? (async () => []),
    dial: network.dial,
    handshakeTimeoutMs: 5_000,
  });
}

async function send(connection: ListenerConnection, text: string): Promise<void> {
  if (connection.status !== "connected") throw new Error("Not connected.");
  await new Promise<void>((resolve) => connection.socket.end(text, resolve));
}

describe("a listener connection under its stored trust", () => {
  it("connects to a pinned origin that serves the pinned key, and carries the request", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    const connection = await secureOverLoopback(listener.port, pinned(SELF_MADE_PIN));

    expect(connection).toMatchObject({ status: "connected", trust: pinned(SELF_MADE_PIN) });
    await send(connection, "GET /api/remote/hello");
    await listener.allClosed();
    expect(listener.requestText()).toBe("GET /api/remote/hello");
  });

  it("sends no server name to a pinned origin, so the listener answers with its own certificate", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    const connection = await secureOverLoopback(listener.port, pinned(SELF_MADE_PIN));

    expect(connection.status).toBe("connected");
    if (connection.status === "connected") connection.socket.destroy();
    await listener.allClosed();
    expect(listener.serverNames()).toEqual([]);
  });

  it("sends the origin's name to a platform-trusted origin, which checks the certificate against it", async () => {
    const listener = await startListener({
      cert: PLATFORM_TRUSTED_CERT,
      key: PLATFORM_TRUSTED_KEY,
    });

    const connection = await secureOverLoopback(listener.port, platform);

    expect(connection.status).toBe("connected");
    if (connection.status === "connected") connection.socket.destroy();
    await listener.allClosed();
    expect(listener.serverNames()).toEqual([HOSTNAME]);
  });

  it("refuses a pinned origin that serves another key before any request byte leaves", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    const connection = await secureOverLoopback(listener.port, pinned(PLATFORM_TRUSTED_PIN));

    expect(connection).toEqual({ status: "refused", reason: "pin-mismatch" });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("never lets platform trust stand in for the pin, even for a certificate the platform trusts", async () => {
    const listener = await startListener({
      cert: PLATFORM_TRUSTED_CERT,
      key: PLATFORM_TRUSTED_KEY,
    });

    // The same listener passes for an origin with no pin, so the platform does trust it.
    const unpinned = await secureOverLoopback(listener.port, platform);
    expect(unpinned.status).toBe("connected");
    if (unpinned.status === "connected") unpinned.socket.destroy();

    const connection = await secureOverLoopback(listener.port, pinned(SELF_MADE_PIN));

    expect(connection).toEqual({ status: "refused", reason: "pin-mismatch" });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("refuses a platform-trusted certificate that names another host than the origin", async () => {
    const listener = await startListener({
      cert: PLATFORM_TRUSTED_CERT,
      key: PLATFORM_TRUSTED_KEY,
    });

    // An IP origin carries no SNI, so the name check cannot ride on it.
    const connection = await secureOverLoopback(listener.port, platform, {
      hostname: "100.101.102.103",
    });

    expect(connection).toEqual({ status: "refused", reason: "platform-untrusted" });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("refuses a self-made certificate for an origin with no pin", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    const connection = await secureOverLoopback(listener.port, platform);

    expect(connection).toEqual({ status: "refused", reason: "platform-untrusted" });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("ignores the certificate's dates for a pinned origin", async () => {
    const listener = await startListener({ cert: EXPIRED_SELF_MADE_CERT, key: SELF_MADE_KEY });

    const connection = await secureOverLoopback(listener.port, pinned(SELF_MADE_PIN));

    expect(connection.status).toBe("connected");
    if (connection.status === "connected") connection.socket.destroy();
  });

  it("makes a staged pin current on the first connection that passes only that pin", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });
    const trust: ListenerOriginTrust = {
      current: { kind: "pinned", pin: PLATFORM_TRUSTED_PIN },
      staged: { trust: { kind: "pinned", pin: SELF_MADE_PIN }, until: "2026-10-20T00:00:00.000Z" },
    };

    const connection = await secureOverLoopback(listener.port, trust);

    expect(connection).toMatchObject({ status: "connected", trust: pinned(SELF_MADE_PIN) });
    if (connection.status === "connected") connection.socket.destroy();
  });

  it.each(["X25519MLKEM768", "X25519"] as const)(
    "connects to a listener accepting only %s and negotiates that group",
    async (curve) => {
      const listener = await startListener({
        cert: SELF_MADE_CERT,
        key: SELF_MADE_KEY,
        ecdhCurve: curve,
      });

      const connection = await secureOverLoopback(listener.port, pinned(SELF_MADE_PIN));

      expect(connection.status).toBe("connected");
      if (connection.status !== "connected") return;
      try {
        const ephemeral = connection.socket.getEphemeralKeyInfo();
        expect(ephemeral !== null && "name" in ephemeral ? ephemeral.name : undefined).toBe(curve);
      } finally {
        connection.socket.destroy();
      }
      await listener.allClosed();
    },
  );
});

describe("a listener handshake that cannot be judged", () => {
  it("refuses a listener that offers only TLS 1.2, whose renegotiation could swap the judged certificate", async () => {
    const listener = await startListener({
      cert: SELF_MADE_CERT,
      key: SELF_MADE_KEY,
      maxVersion: "TLSv1.2",
    });

    await expect(secureOverLoopback(listener.port, pinned(SELF_MADE_PIN))).resolves.toEqual({
      status: "failed",
      reason: "handshake-failed",
    });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("closes the connection without sending anything when the judgement itself fails", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    await expect(
      secureOverLoopback(listener.port, pinned(SELF_MADE_PIN), {
        now: () => {
          throw new Error("No clock.");
        },
      }),
    ).resolves.toEqual({ status: "failed", reason: "handshake-failed" });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
  });

  it("gives up on a listener that never finishes the handshake", async () => {
    // It reads what arrives, so it sees the client close, and never answers.
    const silent = createTcpServer((socket) => socket.on("error", () => undefined).resume());
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const address = silent.address();
    if (address === null || typeof address === "string") throw new Error("No listener port.");
    closers.push(
      () =>
        new Promise((resolve) => {
          silent.close(() => resolve());
        }),
    );

    await expect(
      secureOverLoopback(address.port, pinned(SELF_MADE_PIN), { handshakeTimeoutMs: 100 }),
    ).resolves.toEqual({ status: "failed", reason: "handshake-failed" });
  });
});

describe("the address a listener connection reaches", () => {
  it("refuses a *.ts.net name that resolves to a public address without dialling it", async () => {
    const dial = vi.fn(dialLoopback.bind(undefined, 1));

    const connection = await connectOver(
      {
        origin: "https://funnel-host.example-tailnet.ts.net",
        trust: pinned(SELF_MADE_PIN),
      },
      {
        resolve: async () => ["203.0.113.7"],
        dial,
      },
    );

    expect(connection).toEqual({ status: "refused", reason: "not-private-address" });
    expect(dial).not.toHaveBeenCalled();
  });

  it("refuses a name that resolves to a private and a public address", async () => {
    const dial = vi.fn(dialLoopback.bind(undefined, 1));

    const connection = await connectOver(
      {
        origin: "https://listener.example-tailnet.ts.net:8443",
        trust: pinned(SELF_MADE_PIN),
      },
      {
        resolve: async () => ["100.101.102.103", "203.0.113.7"],
        dial,
      },
    );

    expect(connection).toEqual({ status: "refused", reason: "not-private-address" });
    expect(dial).not.toHaveBeenCalled();
  });

  it("refuses a peer outside the private network before the TLS handshake starts", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });
    const dialled: Array<{ readonly address: string; readonly port: number }> = [];

    const connection = await connectOver(
      {
        origin: "https://listener.example-tailnet.ts.net:8443",
        trust: pinned(SELF_MADE_PIN),
      },
      {
        resolve: async () => ["100.101.102.103"],
        // A route that lands somewhere other than the judged address, as when a
        // platform resolves and connects in separate steps.
        dial: async (address, port) => {
          dialled.push({ address, port });
          return dialLoopback(listener.port);
        },
      },
    );

    expect(dialled).toEqual([{ address: "100.101.102.103", port: 8443 }]);
    expect(connection).toEqual({ status: "refused", reason: "not-private-address" });
    await listener.allClosed();
    expect(listener.rawByteCount()).toBe(0);
  });

  it("reports a name that does not resolve, or an address that does not answer, as unreachable", async () => {
    const options = {
      origin: "https://listener.example-tailnet.ts.net:8443",
      trust: pinned(SELF_MADE_PIN),
    };

    await expect(
      connectOver(options, {
        resolve: async () => {
          throw new Error("ENOTFOUND");
        },
        dial: dialLoopback.bind(undefined, 1),
      }),
    ).resolves.toEqual({ status: "failed", reason: "unreachable", stage: "address" });
    await expect(
      connectOver(options, {
        resolve: async () => ["100.101.102.103"],
        dial: async () => {
          throw new Error("ECONNREFUSED");
        },
      }),
    ).resolves.toEqual({ status: "failed", reason: "unreachable", stage: "reach" });
  });

  it("refuses an origin whose address is public before dialling it", async () => {
    const connection = await connectListener({
      origin: "https://203.0.113.7:8443",
      trust: pinned(SELF_MADE_PIN),
    });

    expect(connection).toEqual({ status: "refused", reason: "not-private-address" });
  });
});

describe("a fetch held to a listener's trust", () => {
  const ORIGIN = "https://listener.example-tailnet.ts.net:8443";

  /** An HTTPS listener on loopback that answers every request and records what reached it. */
  async function startHttpsListener(
    responseHeaders: () => Record<string, string> = () => ({}),
    onRequest?: (
      req: import("node:http").IncomingMessage,
      res: import("node:http").ServerResponse,
    ) => boolean,
  ) {
    const requests: string[] = [];
    const server = createHttpsServer({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY }, (req, res) => {
      if (onRequest?.(req, res) === true) return;
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      req.on("end", () => {
        requests.push(`${req.method} ${req.url} host=${req.headers.host} ${body}`);
        res.writeHead(201, {
          "content-type": "application/json",
          "x-octant-test": "yes",
          ...responseHeaders(),
        });
        res.end(JSON.stringify({ answered: true }));
      });
    });
    server.on("tlsClientError", () => undefined);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("No listener port.");
    closers.push(
      () =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    );
    return { port: address.port, requests, server };
  }

  /** Dials loopback but reports the Tailscale peer the judged address names. */
  function fetchFor(
    port: number,
    trust: ListenerOriginTrust,
    onTrust?: ListenerConnectionOptions["onTrust"],
    now: () => number = () => NOW,
  ) {
    return testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust, now, ...(onTrust === undefined ? {} : { onTrust }) },
      {
        resolve: async () => ["100.101.102.103"],
        dial: async () => {
          const socket = await dialLoopback(port);
          Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
          return socket;
        },
        handshakeTimeoutMs: 5_000,
      },
    );
  }

  /** A transition from the self-made key to the platform-trusted one, signed for `origin`. */
  function signedTransition(origin: string) {
    const unsigned = Schema.decodeUnknownSync(
      ListenerKeyTransition.mapFields(Struct.omit(["signature"])),
    )({
      version: 1,
      hostId: "11111111-1111-4111-8111-111111111111",
      origin,
      oldPin: SELF_MADE_PIN,
      newPin: PLATFORM_TRUSTED_PIN,
      oldPublicKey: new X509Certificate(SELF_MADE_CERT).publicKey
        .export({ type: "spki", format: "der" })
        .toString("base64url"),
      preparedAt: new Date(NOW).toISOString(),
      expiresAt: new Date(NOW + LISTENER_KEY_TRANSITION_WINDOW_MS).toISOString(),
    });
    return {
      ...unsigned,
      signature: sign("sha256", Buffer.from(listenerKeyTransitionPayload(unsigned)), {
        key: SELF_MADE_KEY,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
    };
  }

  it("stages a transition signed for the paired origin when it arrives on another of the host's addresses", async () => {
    const route = "https://100.101.102.103:8443";
    const transition = signedTransition(ORIGIN);
    const listener = await startHttpsListener(() => ({
      [LISTENER_KEY_TRANSITION_HEADER]: Buffer.from(JSON.stringify(transition)).toString(
        "base64url",
      ),
    }));
    const over = (pairedOrigin?: string) => {
      let saved = pinned(SELF_MADE_PIN);
      const fetch = testOnlyListenerTls.createListenerFetchOver(
        {
          origin: route,
          ...(pairedOrigin === undefined ? {} : { pairedOrigin }),
          trust: saved,
          now: () => NOW,
          onTrust: (_previous, next) => {
            saved = next;
          },
        },
        {
          resolve: async () => ["100.101.102.103"],
          dial: async () => {
            const socket = await dialLoopback(listener.port);
            Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
            return socket;
          },
          handshakeTimeoutMs: 5_000,
        },
      );
      return { fetch, saved: () => saved };
    };
    const paired = over(ORIGIN);
    await (await paired.fetch(`${route}/api/remote/hello`)).text();
    expect(paired.saved().staged?.trust).toEqual({ kind: "pinned", pin: PLATFORM_TRUSTED_PIN });

    // Without the paired origin, a transition naming another origin is refused.
    const alone = over();
    await (await alone.fetch(`${route}/api/remote/hello`)).text();
    expect(alone.saved().staged).toBeUndefined();
  });

  it("records a signed transition under the old TLS key, persists promotion and refuses missed or expired windows", async () => {
    const transition = signedTransition(ORIGIN);
    const listener = await startHttpsListener(() => ({
      [LISTENER_KEY_TRANSITION_HEADER]: Buffer.from(JSON.stringify(transition)).toString(
        "base64url",
      ),
    }));
    let saved = pinned(SELF_MADE_PIN);
    const fetch = fetchFor(listener.port, saved, (_previous, next) => {
      saved = next;
    });
    await (await fetch(`${ORIGIN}/api/remote/hello`)).text();
    const offline = saved;
    expect(saved.staged?.trust).toEqual({ kind: "pinned", pin: PLATFORM_TRUSTED_PIN });
    listener.server.setSecureContext({ cert: PLATFORM_TRUSTED_CERT, key: PLATFORM_TRUSTED_KEY });
    await (await fetch(`${ORIGIN}/api/remote/hello`)).text();
    expect(saved).toEqual(pinned(PLATFORM_TRUSTED_PIN));
    await (
      await fetchFor(
        listener.port,
        saved,
        undefined,
        () => NOW + 8 * 86400000,
      )(`${ORIGIN}/api/remote/hello`)
    ).text();
    const requestCount = listener.requests.length;
    await expect(
      fetchFor(listener.port, pinned(SELF_MADE_PIN))(`${ORIGIN}/api/remote/hello`),
    ).rejects.toMatchObject({ reason: "pin-mismatch" });
    await expect(
      fetchFor(
        listener.port,
        offline,
        undefined,
        () => NOW + LISTENER_KEY_TRANSITION_WINDOW_MS,
      )(`${ORIGIN}/api/remote/hello`),
    ).rejects.toMatchObject({ reason: "pin-mismatch" });
    await expect(
      fetchFor(listener.port, offline, () => {
        throw new Error("pairing forgotten");
      })(`${ORIGIN}/api/remote/hello`),
    ).rejects.toThrow("pairing forgotten");
    expect(listener.requests).toHaveLength(requestCount);
  });

  it("carries a request to a listener serving the pinned key and reads its answer", async () => {
    const listener = await startHttpsListener();
    const fetch = fetchFor(listener.port, pinned(SELF_MADE_PIN));

    const response = await fetch(`${ORIGIN}/api/remote/pairing?x=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticketId: "t" }),
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("x-octant-test")).toBe("yes");
    await expect(response.json()).resolves.toEqual({ answered: true });
    expect(listener.requests).toEqual([
      `POST /api/remote/pairing?x=1 host=listener.example-tailnet.ts.net:8443 {"ticketId":"t"}`,
    ]);
  });

  it("throws the refusal before a listener serving another key reads any request", async () => {
    const listener = await startHttpsListener();
    const fetch = fetchFor(listener.port, pinned(PLATFORM_TRUSTED_PIN));

    const attempt = fetch(`${ORIGIN}/api/remote/hello`);

    await expect(attempt).rejects.toBeInstanceOf(ListenerTrustRefused);
    await expect(attempt).rejects.toMatchObject({ reason: "pin-mismatch" });
    expect(listener.requests).toEqual([]);
  });

  it("says which stage stopped a listener it could not reach", async () => {
    const unresolved = testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust: pinned(SELF_MADE_PIN) },
      {
        resolve: async () => {
          throw new Error("ENOTFOUND");
        },
        dial: dialLoopback.bind(undefined, 1),
        handshakeTimeoutMs: 5_000,
      },
    );
    const attempt = unresolved(`${ORIGIN}/api/remote/hello`);
    await expect(attempt).rejects.toBeInstanceOf(ListenerUnreachable);
    await expect(attempt).rejects.toMatchObject({ stage: "address" });

    const listener = await startHttpsListener();
    const refused = fetchFor(listener.port, pinned(PLATFORM_TRUSTED_PIN));
    await expect(refused(`${ORIGIN}/api/remote/hello`)).rejects.toMatchObject({
      stage: "certificate",
      reason: "pin-mismatch",
    });
  });

  it("refuses a URL on any origin but its own without connecting", async () => {
    const dial = vi.fn(dialLoopback.bind(undefined, 1));
    const fetch = testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust: pinned(SELF_MADE_PIN) },
      { resolve: async () => ["100.101.102.103"], dial, handshakeTimeoutMs: 5_000 },
    );

    await expect(fetch("https://100.101.102.104:8443/api/remote/hello")).rejects.toThrow(TypeError);
    expect(dial).not.toHaveBeenCalled();
  });

  it("reuses one verified TLS keep-alive connection when keepAlive is enabled", async () => {
    const listener = await startHttpsListener();
    const dial = vi.fn(async () => {
      const socket = await dialLoopback(listener.port);
      Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
      return socket;
    });
    const fetch = testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust: pinned(SELF_MADE_PIN), now: () => NOW, keepAlive: true },
      {
        resolve: async () => ["100.101.102.103"],
        dial,
        handshakeTimeoutMs: 5_000,
      },
    );

    const first = await fetch(`${ORIGIN}/api/chat/threads`);
    await expect(first.json()).resolves.toEqual({ answered: true });
    const second = await fetch(`${ORIGIN}/api/code/threads`);
    await expect(second.json()).resolves.toEqual({ answered: true });

    expect(dial).toHaveBeenCalledTimes(1);
    expect(listener.requests).toHaveLength(2);
  });

  it("uses one-shot connections by default so fresh transports do not leave idle sockets open", async () => {
    const listener = await startHttpsListener();
    const dial = vi.fn(async () => {
      const socket = await dialLoopback(listener.port);
      Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
      return socket;
    });
    const fetch = testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust: pinned(SELF_MADE_PIN), now: () => NOW },
      {
        resolve: async () => ["100.101.102.103"],
        dial,
        handshakeTimeoutMs: 5_000,
      },
    );

    const first = await fetch(`${ORIGIN}/api/chat/threads`);
    await expect(first.json()).resolves.toEqual({ answered: true });
    const second = await fetch(`${ORIGIN}/api/code/threads`);
    await expect(second.json()).resolves.toEqual({ answered: true });

    expect(dial).toHaveBeenCalledTimes(2);
    expect(listener.requests).toHaveLength(2);
  });

  it("does not let six open event streams starve an ordinary keep-alive command", async () => {
    const openStreams: Array<() => void> = [];
    const listener = await startHttpsListener(
      () => ({}),
      (request, response) => {
        if (request.url?.endsWith("/stream")) {
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.write("data: ready\n\n");
          openStreams.push(() => response.end());
          return true;
        }
        return false;
      },
    );
    const dial = vi.fn(async () => {
      const socket = await dialLoopback(listener.port);
      Object.defineProperty(socket, "remoteAddress", { value: "100.101.102.103" });
      return socket;
    });
    const fetch = testOnlyListenerTls.createListenerFetchOver(
      { origin: ORIGIN, trust: pinned(SELF_MADE_PIN), now: () => NOW, keepAlive: true },
      {
        resolve: async () => ["100.101.102.103"],
        dial,
        handshakeTimeoutMs: 5_000,
      },
    );

    const controllers = Array.from({ length: 6 }, () => new AbortController());
    const streams = await Promise.all(
      controllers.map((controller) =>
        fetch(`${ORIGIN}/api/agent/events/stream`, {
          headers: { accept: "text/event-stream" },
          signal: controller.signal,
        }),
      ),
    );
    expect(streams.every((res) => res.status === 200)).toBe(true);

    const command = await fetch(`${ORIGIN}/api/chat/threads`);
    await expect(command.json()).resolves.toEqual({ answered: true });

    for (const end of openStreams) end();
    for (const controller of controllers) controller.abort();
  });

  describe("through a relay", () => {
    /** A hub that admits every device and carries its bytes to a listener on loopback. */
    function relayTo(port: number) {
      const carried = new Set<Socket>();
      vi.stubGlobal(
        "WebSocket",
        class extends EventTarget {
          readonly OPEN = 1;
          readonly CONNECTING = 0;
          readyState = 1;
          binaryType = "";
          readonly #listener = connectTcp(port, "127.0.0.1");
          constructor() {
            super();
            carried.add(this.#listener);
            this.#listener.on("data", (chunk: Buffer) => this.#say(Uint8Array.from(chunk).buffer));
            this.#listener.on("error", () => undefined);
            this.#listener.on("close", () => {
              carried.delete(this.#listener);
              this.close();
            });
            setTimeout(() =>
              this.#say(
                JSON.stringify({
                  challenge: "c".repeat(43),
                  hubMemberId: "33333333-3333-4333-8333-333333333333",
                }),
              ),
            );
          }
          #say(data: unknown) {
            this.dispatchEvent(Object.assign(new Event("message"), { data }));
          }
          send(data: string | Uint8Array) {
            if (typeof data === "string") this.#say(RELAY_OPENED_MESSAGE);
            else this.#listener.write(data);
          }
          close() {
            if (this.readyState === 3) return;
            this.readyState = 3;
            this.#listener.destroy();
            this.dispatchEvent(new Event("close"));
          }
        },
      );
      closers.push(async () => void vi.unstubAllGlobals());
      const fetch = createRelayedListenerFetch({
        origin: ORIGIN,
        trust: pinned(SELF_MADE_PIN),
        relay: {
          url: "wss://hub.example.com/relay/v1",
          targetMemberId: "44444444-4444-4444-8444-444444444444",
          admit: async () => ({ signature: "signature", deviceSpki: "key" }),
        },
      });
      return { fetch, carried };
    }

    it("lets a caller's time limit end the wait for an answer, not the picture that follows it", async () => {
      let show: (frame: string) => void = () => undefined;
      const listener = await startHttpsListener(undefined, (_request, response) => {
        response.writeHead(200, { "content-type": "application/x-ndjson" });
        show = (frame) => void response.write(frame);
        show("first\n");
        return true;
      });
      const { fetch, carried } = relayTo(listener.port);
      const limit = new AbortController();

      const response = await fetch(`${ORIGIN}/api/browser/remote-control/stream`, {
        method: "POST",
        body: "{}",
        signal: limit.signal,
      });
      const picture = response.body!.getReader();
      const next = async () => new TextDecoder().decode((await picture.read()).value);
      expect(await next()).toBe("first\n");
      limit.abort(new DOMException("Too slow.", "TimeoutError"));
      show("second\n");
      expect(await next()).toBe("second\n");

      await picture.cancel();
      await vi.waitFor(() => expect(carried.size).toBe(0));
    });

    it("ends the request, and its connection, while no answer has come", async () => {
      const asked = Promise.withResolvers<void>();
      const listener = await startHttpsListener(undefined, () => {
        asked.resolve();
        return true;
      });
      const { fetch, carried } = relayTo(listener.port);
      const limit = new AbortController();
      const answer = fetch(new Request(`${ORIGIN}/api/chat/threads`, { signal: limit.signal }));
      await asked.promise;
      limit.abort(new DOMException("Too slow.", "TimeoutError"));
      await expect(answer).rejects.toMatchObject({ name: "TimeoutError" });
      await vi.waitFor(() => expect(carried.size).toBe(0));
      await expect(
        fetch(`${ORIGIN}/api/chat/threads`, { signal: limit.signal }),
      ).rejects.toMatchObject({ name: "TimeoutError" });
    });
  });
});

describe("reading the key an unknown computer serves", () => {
  /** A loopback connection that reports `peer` as the address it reached. */
  const dialAs = (port: number, peer: string) => async (): Promise<Socket> => {
    const socket = await dialLoopback(port);
    Object.defineProperty(socket, "remoteAddress", { value: peer });
    return socket;
  };
  const read = (
    origin: string,
    dial: (address: string, port: number) => Promise<Socket>,
    handshakeTimeoutMs = 5_000,
  ) =>
    testOnlyListenerTls.readServedListenerPinOver(origin, {
      resolve: async () => [],
      dial,
      handshakeTimeoutMs,
    });

  it("reads the pin and closes without sending a request byte or a server name", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    const served = await read(
      "https://100.101.102.103:8443",
      dialAs(listener.port, "100.101.102.103"),
    );

    expect(served).toEqual({ status: "served", pin: SELF_MADE_PIN });
    await listener.allClosed();
    expect(listener.requestText()).toBe("");
    expect(listener.serverNames()).toEqual([]);
  });

  it("never dials a public address", async () => {
    const dial = vi.fn();

    expect(await read("https://8.8.8.8:8443", dial)).toEqual({
      status: "refused",
      reason: "not-private-address",
    });
    expect(dial).not.toHaveBeenCalled();
  });

  it("stops before the handshake when the peer it reached is not private", async () => {
    const listener = await startListener({ cert: SELF_MADE_CERT, key: SELF_MADE_KEY });

    expect(
      await read("https://100.101.102.103:8443", dialAs(listener.port, "203.0.113.7")),
    ).toEqual({ status: "refused", reason: "not-private-address" });
    await listener.allClosed();
    expect(listener.rawByteCount()).toBe(0);
  });

  it("gives up on a port that speaks no TLS, and hangs up", async () => {
    const silent = createTcpServer();
    const hungUp = new Promise<void>((resolve) => {
      closers.push(() => new Promise((closed) => silent.close(() => closed())));
      silent.once("connection", (socket) => socket.once("close", () => resolve()).resume());
    });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const address = silent.address();
    if (address === null || typeof address === "string") throw new Error("No port.");

    expect(
      await read("https://100.101.102.103:8443", dialAs(address.port, "100.101.102.103"), 50),
    ).toEqual({ status: "failed" });
    await hungUp;
  });
});

describe("turning platform validation off", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourceRoots = [here, join(here, "../../cli/src")];
  const shippedSources = sourceRoots.flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path) && !/\.test(-certs)?\.tsx?$/.test(path))
      .map((path) => ({ path: join(root, path), text: readFileSync(join(root, path), "utf8") })),
  );

  it("happens only where the pin judgement decides instead", () => {
    // A client that skips chain validation without checking the pin would
    // accept any certificate, so only the listener connection may do it.
    // Any `rejectUnauthorized` other than a literal `true` counts, as does a
    // server identity check that accepts every name.
    const offenders = shippedSources
      .filter(({ text }) =>
        /rejectUnauthorized\s*:\s*(?!true\b)|NODE_TLS_REJECT_UNAUTHORIZED|checkServerIdentity\s*:\s*\(\s*\)\s*=>\s*(?:undefined|\{\s*\})/.test(
          text,
        ),
      )
      .map(({ path }) => path);

    expect(offenders).toEqual([join(here, "remoteListenerTlsNode.ts")]);
  });

  it("leaves the replaceable network seams to tests", () => {
    // Replacing resolution or dialling would let a caller skip the address
    // rule, so only test sources may reach for them.
    const offenders = shippedSources
      .filter(({ text }) => text.includes("testOnlyListenerTls"))
      .map(({ path }) => path);

    expect(offenders).toEqual([join(here, "remoteListenerTlsNode.ts")]);
  });
});

import { spawn } from "node:child_process";
import { once } from "node:events";
import { request, type RequestOptions } from "node:https";
import { checkServerIdentity, connect as connectTls, type TLSSocket } from "node:tls";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "./privateListener.test-certs";
import {
  drainRelayedConnection,
  RelayedConnectionRoom,
  relayedRequestRefused,
  serveRelayedConnection,
} from "./relayedConnection";
import {
  WebSocketEndpoint,
  acceptWebSocketUpgrade,
  newWebSocketKey,
  webSocketAcceptFor,
} from "./webSocketRelay";

function duplexPair(): readonly [Duplex, Duplex] {
  let aClosed = false;
  let bClosed = false;
  const a: Duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      if (!bClosed) b.push(Buffer.from(chunk));
      callback();
    },
    final(callback) {
      if (!bClosed) {
        bClosed = true;
        b.push(null);
      }
      callback();
    },
    destroy(error, callback) {
      if (!bClosed) {
        bClosed = true;
        b.push(null);
        b.destroy();
      }
      callback(error);
    },
  });
  const b: Duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      if (!aClosed) a.push(Buffer.from(chunk));
      callback();
    },
    final(callback) {
      if (!aClosed) {
        aClosed = true;
        a.push(null);
      }
      callback();
    },
    destroy(error, callback) {
      if (!aClosed) {
        aClosed = true;
        a.push(null);
        a.destroy();
      }
      callback(error);
    },
  });
  return [a, b] as const;
}

async function openRelayedUpgrade(input: {
  readonly path: string;
  readonly host?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch: Parameters<typeof serveRelayedConnection>[0]["fetch"];
}) {
  const [clientRaw, serverRaw] = duplexPair();
  const origin = "https://100.101.102.103:8443";
  const server = serveRelayedConnection({
    socket: serverRaw,
    tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
    origin,
    fetch: input.fetch,
    facts: {
      listenerTrust: "remote",
      sourceClass: "tailscale",
      sourceKey: "test-relay-source",
      relayed: true,
    },
    maxBodyBytes: 64 * 1024,
  });
  const tlsSocket = connectTls({
    socket: clientRaw,
    ca: PRIVATE_LISTENER_TEST_CERT,
    checkServerIdentity: (_host, certificate) => checkServerIdentity("192.168.1.20", certificate),
    minVersion: "TLSv1.3",
  });
  await new Promise<void>((resolve, reject) => {
    tlsSocket.once("secureConnect", resolve);
    tlsSocket.once("error", reject);
  });
  const key = newWebSocketKey();
  const extraHeaders = Object.entries(input.headers ?? {}).map(([k, v]) => `${k}: ${v}`);
  tlsSocket.write(
    [
      `GET ${input.path} HTTP/1.1`,
      `Host: ${input.host ?? "100.101.102.103:8443"}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
      ...extraHeaders,
      "",
      "",
    ].join("\r\n"),
  );
  const handshake = await new Promise<{ readonly head: string; readonly rest: Buffer }>(
    (resolve, reject) => {
      let received = Buffer.alloc(0);
      const onData = (chunk: Buffer) => {
        received = Buffer.concat([received, chunk]);
        const split = received.indexOf("\r\n\r\n");
        if (split >= 0) {
          tlsSocket.off("data", onData);
          tlsSocket.off("error", reject);
          resolve({
            head: received.subarray(0, split).toString("latin1"),
            rest: received.subarray(split + 4),
          });
        }
      };
      tlsSocket.on("data", onData);
      tlsSocket.once("error", reject);
    },
  );
  return { server, serverRaw, clientRaw, tlsSocket, key, handshake };
}

describe("what a relayed request may never reach", () => {
  it("refuses pairing, hub and desktop routes, and changes to devices or the pause", () => {
    for (const [method, path] of [
      ["POST", "/api/remote/pairing/claim"],
      ["GET", "/api/remote/pairing/status"],
      ["POST", "/api/hub/join"],
      ["GET", "/api/desktop/remote/devices"],
      ["POST", "/api/remote/devices/sign-out-others"],
      ["POST", "/api/remote/access-pause"],
    ] as const) {
      expect(relayedRequestRefused(method, path), `${method} ${path}`).toBe(true);
    }
    expect(relayedRequestRefused("GET", "/api/remote/devices")).toBe(false);
    expect(relayedRequestRefused("POST", "/api/thread-message-queue")).toBe(false);
  });

  it("refuses a path that would resolve somewhere else than where it was checked", () => {
    for (const path of [
      "/api/x/../remote/pairing",
      "/api/%2e%2e/api/remote/pairing",
      "/api/%2E%2E/hub/join",
      "/api/remote/devices/a/../sign-out-others",
      "/./api/hub/join",
      "/api/..",
      "/api\\..\\hub\\join",
      "/api/%5chub",
      "https://elsewhere.example/api/remote/pairing",
      "//elsewhere.example/api/hub/join",
      "api/hub/join",
    ]) {
      expect(relayedRequestRefused("POST", path), path).toBe(true);
    }
  });
});

describe("WebSocket upgrades inside a relayed connection", () => {
  it("proxies an authorized WebSocket upgrade, echoes messages, and closes immediately when the outer relay ends", async () => {
    let serverClosedCode: number | undefined;
    const { server, serverRaw, tlsSocket, key, handshake } = await openRelayedUpgrade({
      path: "/api/server-proxy/live-echo",
      headers: { authorization: "Bearer ok" },
      fetch: async (request) => {
        if (request.headers.get("authorization") !== "Bearer ok") {
          return new Response("unauthorized", { status: 401 });
        }
        return acceptWebSocketUpgrade(
          {
            protocol: "octant.echo",
            open: (peer) => ({
              message: (msg) => peer.send(msg),
              closed: (code) => {
                serverClosedCode = code;
              },
            }),
            cancel: () => undefined,
          },
          { "cache-control": "no-store" },
        );
      },
    });
    const lines = handshake.head.split("\r\n");
    expect(lines[0]).toBe("HTTP/1.1 101 Switching Protocols");
    expect(lines).toContain(`Sec-WebSocket-Accept: ${webSocketAcceptFor(key)}`);
    expect(lines).toContain("Sec-WebSocket-Protocol: octant.echo");

    const client = new WebSocketEndpoint(tlsSocket, "client", 64 * 1024);
    const echoed = new Promise<string>((resolve) => {
      client.start(
        {
          message: (msg) => resolve(Buffer.from(msg.data).toString("utf8")),
          closed: () => undefined,
        },
        handshake.rest,
      );
    });
    client.send({ text: true, data: Buffer.from("hello-relayed-ws") });
    expect(await echoed).toBe("hello-relayed-ws");

    // Ending the outer relay stream tears down the inner upgraded WebSocket immediately.
    serverRaw.destroy();
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    expect(serverClosedCode).not.toBeUndefined();
    server.close();
  });

  it("refuses forbidden hub/pairing paths and unauthorized upgrades before switching protocols", async () => {
    let reached = false;
    const forbidden = await openRelayedUpgrade({
      path: "/api/hub/relay/" + "a".repeat(64),
      fetch: async () => {
        reached = true;
        return new Response("unexpected", { status: 200 });
      },
    });
    expect(forbidden.handshake.head.split("\r\n")[0]).toMatch(/^HTTP\/1\.1 403 /);
    expect(reached).toBe(false);
    forbidden.tlsSocket.destroy();
    forbidden.serverRaw.destroy();
    forbidden.server.close();

    const unauthorized = await openRelayedUpgrade({
      path: "/api/server-proxy/live-echo",
      fetch: async () =>
        Response.json({ status: "refused", kind: "unauthorized" }, { status: 401 }),
    });
    expect(unauthorized.handshake.head.split("\r\n")[0]).toMatch(/^HTTP\/1\.1 401 /);
    unauthorized.tlsSocket.destroy();
    unauthorized.serverRaw.destroy();
    unauthorized.server.close();
  });

  it("delivers an in-flight rotation receipt before closing a drained relayed connection", async () => {
    const [clientRaw, serverRaw] = duplexPair();
    const origin = "https://100.101.102.103:8443";
    const server = serveRelayedConnection({
      socket: serverRaw,
      tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
      origin,
      fetch: async () => {
        // Mirrors selfRotateDevice() firing onDeviceKeyRotated -> spoke.sweep("after-response")
        // synchronously before returning the rotation receipt.
        expect(drainRelayedConnection(serverRaw)).toBe(true);
        return Response.json({ result: "applied", credentialGeneration: 2 });
      },
      facts: {
        listenerTrust: "remote",
        sourceClass: "tailscale",
        sourceKey: "test-relay-source",
        relayed: true,
      },
      maxBodyBytes: 64 * 1024,
    });
    const tlsSocket = connectTls({
      socket: clientRaw,
      ca: PRIVATE_LISTENER_TEST_CERT,
      checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
      minVersion: "TLSv1.3",
    });
    await new Promise<void>((resolve, reject) => {
      tlsSocket.once("secureConnect", () => resolve());
      tlsSocket.once("error", reject);
    });
    const responseData = new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      tlsSocket.on("data", (chunk: Buffer) => chunks.push(chunk));
      tlsSocket.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      tlsSocket.once("error", reject);
    });
    tlsSocket.write(
      `POST /api/remote/auth/device/rotate HTTP/1.1\r\nHost: 100.101.102.103:8443\r\nContent-Length: 2\r\n\r\n{}`,
    );
    const rawResponse = await responseData;
    expect(rawResponse).toContain("HTTP/1.1 200 OK");
    expect(rawResponse).toContain('"result":"applied"');
    expect(rawResponse).toContain('"credentialGeneration":2');
    expect(rawResponse.toLowerCase()).toContain("connection: close");
    tlsSocket.destroy();
    serverRaw.destroy();
    server.close();
  });

  it.each(["X25519MLKEM768", "X25519"] as const)(
    "completes a relayed TLS 1.3 handshake for a client offering only %s",
    async (curve) => {
      const [clientRaw, serverRaw] = duplexPair();
      const server = serveRelayedConnection({
        socket: serverRaw,
        tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
        origin: "https://100.101.102.103:8443",
        fetch: async () => new Response("ok", { status: 200 }),
        facts: {
          listenerTrust: "remote",
          sourceClass: "tailscale",
          sourceKey: "test-relay-source",
          relayed: true,
        },
        maxBodyBytes: 64 * 1024,
      });
      const tlsSocket = connectTls({
        socket: clientRaw,
        ca: PRIVATE_LISTENER_TEST_CERT,
        checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
        minVersion: "TLSv1.3",
        ecdhCurve: curve,
      });
      try {
        await new Promise<void>((resolve, reject) => {
          tlsSocket.once("secureConnect", () => resolve());
          tlsSocket.once("error", reject);
        });
        const ephemeral = tlsSocket.getEphemeralKeyInfo();
        expect(ephemeral !== null && "name" in ephemeral ? ephemeral.name : undefined).toBe(curve);
        const responseText = new Promise<string>((resolve, reject) => {
          const chunks: Buffer[] = [];
          tlsSocket.on("data", (chunk: Buffer) => chunks.push(chunk));
          tlsSocket.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          tlsSocket.once("error", reject);
        });
        tlsSocket.write(
          "GET /api/remote/devices HTTP/1.1\r\nHost: 100.101.102.103:8443\r\nConnection: close\r\n\r\n",
        );
        expect(await responseText).toContain("HTTP/1.1 200 OK");
      } finally {
        tlsSocket.destroy();
        serverRaw.destroy();
        server.close();
      }
    },
  );
});

/** One relayed connection a test speaks raw HTTP on, as a device that keeps it for its next request. */
async function openRelayed(
  input: {
    readonly fetch?: Parameters<typeof serveRelayedConnection>[0]["fetch"];
    readonly idleMs?: number;
    readonly maxBodyBytes?: number;
    readonly room?: RelayedConnectionRoom;
  } = {},
) {
  const [clientRaw, serverRaw] = duplexPair();
  input.room?.add(serverRaw);
  const server = serveRelayedConnection({
    socket: serverRaw,
    tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
    origin: "https://100.101.102.103:8443",
    fetch: input.fetch ?? (async (asked) => new Response(new URL(asked.url).pathname)),
    facts: {
      listenerTrust: "remote",
      sourceClass: "tailscale",
      sourceKey: "test-relay-source",
      relayed: true,
    },
    maxBodyBytes: input.maxBodyBytes ?? 64 * 1024,
    ...(input.idleMs === undefined ? {} : { idleMs: input.idleMs }),
  });
  const tlsSocket = connectTls({
    socket: clientRaw,
    ca: PRIVATE_LISTENER_TEST_CERT,
    checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
    minVersion: "TLSv1.3",
  });
  tlsSocket.on("error", () => undefined);
  await once(tlsSocket, "secureConnect");
  return {
    serverRaw,
    ask: askOver(tlsSocket),
    end: () => {
      tlsSocket.destroy();
      serverRaw.destroy();
      server.close();
    },
  };
}

/** Sends one request, and gives back everything up to the end of its chunked answer. */
function askOver(tlsSocket: TLSSocket) {
  let received = "";
  tlsSocket.on("data", (chunk: Buffer) => {
    received += chunk.toString("latin1");
  });
  return async (lines: ReadonlyArray<string>, body = ""): Promise<string> => {
    received = "";
    const head = [...lines, "Host: 100.101.102.103:8443", "Connection: keep-alive"].join("\r\n");
    tlsSocket.write(`${head}\r\n\r\n${body}`);
    await vi.waitFor(() => expect(received).toMatch(/\r\n0\r\n\r\n$/), {
      interval: 2,
      timeout: 10_000,
    });
    return received;
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a relayed connection that waits for another request", () => {
  it("answers one request after another, and says for how long it waits", async () => {
    const connection = await openRelayed();
    try {
      const first = await connection.ask(["GET /first HTTP/1.1"]);
      expect(first).toContain("/first");
      expect(first).toMatch(/keep-alive: timeout=120/i);
      expect(await connection.ask(["GET /second HTTP/1.1"])).toContain("/second");
    } finally {
      connection.end();
    }
  });

  it("ends when nothing follows, also when nothing was ever asked", async () => {
    const answered = await openRelayed({ idleMs: 150 });
    const silent = await openRelayed({ idleMs: 150 });
    try {
      await answered.ask(["GET /first HTTP/1.1"]);
      await wait(90);
      expect(answered.serverRaw.destroyed).toBe(false);
      await vi.waitFor(() => {
        expect(answered.serverRaw.destroyed).toBe(true);
        expect(silent.serverRaw.destroyed).toBe(true);
      });
    } finally {
      answered.end();
      silent.end();
    }
  });

  it("goes on for as long as an answer lasts", async () => {
    let finish = () => {};
    const connection = await openRelayed({
      idleMs: 60,
      fetch: async () =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              controller.enqueue(Buffer.from("begun"));
              finish = () => controller.close();
            },
          }),
        ),
    });
    try {
      const answer = connection.ask(["GET /events/stream HTTP/1.1"]);
      await wait(200);
      expect(connection.serverRaw.destroyed).toBe(false);
      finish();
      expect(await answer).toContain("begun");
      await vi.waitFor(() => expect(connection.serverRaw.destroyed).toBe(true));
    } finally {
      connection.end();
    }
  });

  it("takes nothing after a request too large to read", async () => {
    const connection = await openRelayed({ maxBodyBytes: 4 });
    try {
      const answer = await connection.ask(
        ["POST /api/projects HTTP/1.1", "Content-Length: 400000"],
        "x".repeat(100_000),
      );
      expect(answer).toContain("HTTP/1.1 413");
      expect(answer).toMatch(/connection: close/i);
    } finally {
      connection.end();
    }
  });

  it("makes room for others, the longest waiting first, and never by ending an answer", async () => {
    const room = new RelayedConnectionRoom(2, 1_000);
    let finish = () => {};
    const answering = await openRelayed({
      room,
      fetch: () =>
        new Promise((resolve) => {
          finish = () => resolve(new Response("late"));
        }),
    });
    const longest = await openRelayed({ room });
    const all = [answering, longest];
    const open = () => all.map(({ serverRaw }) => !serverRaw.destroyed);
    try {
      const late = answering.ask(["GET /late HTTP/1.1"]);
      await longest.ask(["GET /first HTTP/1.1"]);
      const shorter = await openRelayed({ room });
      all.push(shorter);
      await wait(5);
      await shorter.ask(["GET /first HTTP/1.1"]);
      // Both just answered, so a next request may already be on its way.
      await wait(300);
      expect(open()).toEqual([true, true, true]);
      await vi.waitFor(() => expect(open()).toEqual([true, false, true]), 3_000);
      await wait(1_200);
      expect(open()).toEqual([true, false, true]);

      // Two that were asked nothing yet are not waiting for another request.
      all.push(await openRelayed({ room }), await openRelayed({ room }));
      await vi.waitFor(() => expect(open()).toEqual([true, false, false, true, true]), 3_000);
      finish();
      expect(await late).toContain("late");
    } finally {
      for (const connection of all) connection.end();
    }
  }, 15_000);

  it("makes room also when connections that were in use together all start to wait", async () => {
    const room = new RelayedConnectionRoom(2, 1_000);
    const finish: Array<() => void> = [];
    const all = await Promise.all(
      Array.from({ length: 5 }, () =>
        openRelayed({
          room,
          fetch: () =>
            new Promise((resolve) => finish.push(() => resolve(new Response("together")))),
        }),
      ),
    );
    try {
      const answers = all.map(({ ask }) => ask(["GET /together HTTP/1.1"]));
      await vi.waitFor(() => expect(finish).toHaveLength(5));
      await wait(1_200);
      expect(all.every(({ serverRaw }) => !serverRaw.destroyed)).toBe(true);
      for (const each of finish) each();
      for (const answer of await Promise.all(answers)) expect(answer).toContain("together");
      await vi.waitFor(
        () => expect(all.filter(({ serverRaw }) => !serverRaw.destroyed)).toHaveLength(2),
        3_000,
      );
    } finally {
      for (const connection of all) connection.end();
    }
  }, 15_000);

  it("ends with an answer that breaks off, so the device does not wait for the rest", async () => {
    const connection = await openRelayed({
      fetch: async () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(Buffer.from("part")),
            pull: (controller) => controller.error(new Error("The file changed.")),
          }),
          { headers: { "content-length": "100" } },
        ),
    });
    try {
      void connection.ask(["GET /api/video/clip HTTP/1.1"]).catch(() => undefined);
      await vi.waitFor(() => expect(connection.serverRaw.destroyed).toBe(true));
    } finally {
      connection.end();
    }
  });
});

/** A headless host runs on Bun, whose HTTPS server takes no stream it did not accept itself. */
describe("a relayed connection to a headless host", () => {
  it("answers requests and carries a WebSocket", async () => {
    const host = spawn("bun", [
      fileURLToPath(new URL("./relayedConnection.integration-fixture.ts", import.meta.url)),
    ]);
    try {
      const [line] = (await once(host.stdout, "data")) as [Buffer];
      const to: RequestOptions = {
        host: "127.0.0.1",
        port: Number(line.toString()),
        ca: PRIVATE_LISTENER_TEST_CERT,
        checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
        minVersion: "TLSv1.3",
        agent: false,
      };
      const ask = async (method: string, path: string, body = "") => {
        const outgoing = request({ ...to, method, path });
        outgoing.end(body);
        const [response] = await once(outgoing, "response");
        let text = "";
        for await (const chunk of response) text += String(chunk);
        return { status: response.statusCode, text };
      };
      expect(await ask("POST", "/api/projects", "hello")).toEqual({
        status: 200,
        text: "POST hello",
      });
      expect((await ask("GET", "/large")).text).toHaveLength(2_000_000);
      expect((await ask("POST", "/api/remote/pairing")).status).toBe(403);

      const key = newWebSocketKey();
      const upgrade = request({
        ...to,
        path: "/echo",
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-key": key,
          "sec-websocket-version": "13",
        },
      });
      upgrade.end();
      const [response, socket, head] = await once(upgrade, "upgrade");
      expect(response.headers["sec-websocket-accept"]).toBe(webSocketAcceptFor(key));
      const page = new WebSocketEndpoint(socket, "client", 64 * 1024);
      const echoed = new Promise<string>((resolve) => {
        page.start(
          {
            message: ({ data }) => resolve(Buffer.from(data).toString("utf8")),
            closed: () => undefined,
          },
          head,
        );
      });
      page.send({ text: true, data: Buffer.from("hello") });
      expect(await echoed).toBe("hello");
      page.close(1000, "");
    } finally {
      host.kill();
    }
  }, 20_000);

  it("sends an answer whole to a device that takes longer over it than a connection may wait", async () => {
    const host = spawn("bun", [
      fileURLToPath(new URL("./relayedConnection.integration-fixture.ts", import.meta.url)),
      "300",
      "slow",
    ]);
    try {
      const [line] = (await once(host.stdout, "data")) as [Buffer];
      const outgoing = request({
        host: "127.0.0.1",
        port: Number(line.toString()),
        path: "/large",
        ca: PRIVATE_LISTENER_TEST_CERT,
        checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
        minVersion: "TLSv1.3",
        agent: false,
      });
      outgoing.end();
      const [response] = await once(outgoing, "response");
      const began = performance.now();
      let bytes = 0;
      for await (const chunk of response) bytes += (chunk as Buffer).length;
      expect(bytes).toBe(2_000_000);
      expect(performance.now() - began).toBeGreaterThan(600);
    } finally {
      host.kill();
    }
  }, 20_000);

  it("answers several requests on one connection, and ends it when nothing follows", async () => {
    const host = spawn("bun", [
      fileURLToPath(new URL("./relayedConnection.integration-fixture.ts", import.meta.url)),
      "400",
    ]);
    try {
      const [line] = (await once(host.stdout, "data")) as [Buffer];
      const tlsSocket = connectTls({
        host: "127.0.0.1",
        port: Number(line.toString()),
        ca: PRIVATE_LISTENER_TEST_CERT,
        checkServerIdentity: (_host, cert) => checkServerIdentity("192.168.1.20", cert),
        minVersion: "TLSv1.3",
      });
      tlsSocket.on("error", () => undefined);
      await once(tlsSocket, "secureConnect");
      const ask = askOver(tlsSocket);
      expect(await ask(["GET /first HTTP/1.1"])).toContain("GET ");
      await wait(250);
      const second = await ask(["POST /second HTTP/1.1", "Content-Length: 5"], "hello");
      expect(second).toContain("POST hello");
      const answered = performance.now();
      await once(tlsSocket, "close");
      expect(performance.now() - answered).toBeGreaterThan(250);
    } finally {
      host.kill();
    }
  }, 20_000);
});

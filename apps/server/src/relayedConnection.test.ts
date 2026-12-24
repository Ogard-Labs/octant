import { spawn } from "node:child_process";
import { once } from "node:events";
import { request, type RequestOptions } from "node:https";
import { checkServerIdentity, connect as connectTls } from "node:tls";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "./privateListener.test-certs";
import {
  drainRelayedConnection,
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
});

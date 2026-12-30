import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createWorktreePreviewGateway } from "./worktreePreviewGateway";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_FOLDERLESS_ATTACHMENT_BYTES,
  MAX_CODE_FILE_BODY_SIZE,
  MAX_JSON_REQUEST_BODY_SIZE,
  type RequestTransportFacts,
} from "./server";
import { deriveTransportFactsFromPeer } from "./remoteRequestFacts";
import { nodeServe } from "./nodeServe";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  acceptWebSocketUpgrade,
  type WebSocketPeer,
} from "./webSocketRelay";
import {
  createRemoteAdmissionPolicy,
  createRemoteBoundaryFetch,
} from "./remote/remoteAdmissionPolicy";

interface RawResponse {
  readonly body: string;
  readonly status: number | undefined;
}

/**
 * Resolves once the server has started reading the response body. Rejects if a
 * request fails before that, so the test's `finally` still stops its servers
 * instead of hanging until the test times out.
 */
function untilReading(
  reading: Promise<unknown>,
  ...responses: ReadonlyArray<Promise<Response>>
): Promise<unknown> {
  return Promise.race([
    reading,
    ...responses.map((response) => response.then(() => new Promise<never>(() => undefined))),
  ]);
}

function rawRequest(
  url: URL,
  options: {
    readonly headers?: Readonly<Record<string, string>>;
    readonly chunks?: readonly string[];
    readonly method?: "GET" | "HEAD" | "POST";
    // A request target the URL type cannot carry: `new URL()` would resolve it
    // before it ever reached the wire, which is the whole thing under test.
    readonly rawTarget?: string;
  },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: options.method ?? "POST",
        headers: options.headers,
        ...(options.rawTarget === undefined ? {} : { path: options.rawTarget }),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () =>
          resolve({ body: Buffer.concat(chunks).toString("utf8"), status: response.statusCode }),
        );
      },
    );
    outgoing.on("error", reject);
    for (const chunk of options.chunks ?? []) outgoing.write(chunk);
    outgoing.end();
  });
}

describe("nodeServe", () => {
  it("bridges Node requests and responses through the Fetch handler", async () => {
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) =>
        Response.json(
          {
            body: await request.text(),
            header: request.headers.get("x-octant-test"),
            method: request.method,
            pathname: new URL(request.url).pathname,
          },
          { status: 201, headers: { "x-octant-runtime": "node" } },
        ),
    });

    try {
      const response = await fetch(new URL("/bridge", server.url), {
        method: "POST",
        headers: { "x-octant-test": "present" },
        body: "payload",
      });

      expect(response.status).toBe(201);
      expect(response.headers.get("x-octant-runtime")).toBe("node");
      expect(await response.json()).toEqual({
        body: "payload",
        header: "present",
        method: "POST",
        pathname: "/bridge",
      });
    } finally {
      await server.stop(true);
    }

    await expect(fetch(server.url)).rejects.toThrow();
  });

  it("rejects a request target that resolves off the host it just checked", async () => {
    const handler = vi.fn(() => new Response("ok"));
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: handler,
    });
    const port = new URL(server.url).port;

    try {
      // URL treats a backslash like a slash for http, so this target resolves
      // exactly as `//attacker.example/path` does. The Host header check passes
      // and the handler would still receive a request wearing another origin.
      const smuggled = await rawRequest(new URL("/", server.url), {
        method: "GET",
        headers: { host: `localhost:${port}` },
        rawTarget: "/\\attacker.example/path",
      });
      expect(smuggled.status).toBe(400);
    } finally {
      await server.stop(true);
    }

    expect(handler).not.toHaveBeenCalled();
  });

  it("uses the caller Host header and rejects mismatched or malformed hosts before dispatch", async () => {
    const capturedUrls: string[] = [];
    const handler = vi.fn((request: Request) => {
      capturedUrls.push(request.url);
      return new Response("ok");
    });
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: handler,
    });
    const port = new URL(server.url).port;

    try {
      const accepted = await rawRequest(new URL("/actual-host", server.url), {
        method: "GET",
        headers: { host: `localhost:${port}` },
      });
      expect(accepted.status).toBe(200);
      expect(capturedUrls).toEqual([`http://localhost:${port}/actual-host`]);

      const mismatch = await rawRequest(new URL("/mismatch", server.url), {
        method: "GET",
        headers: { host: `attacker.example:${port}` },
      });
      expect(mismatch.status).toBe(400);

      const malformed = await rawRequest(new URL("/malformed", server.url), {
        method: "GET",
        headers: { host: "localhost:not-a-port" },
      });
      expect(malformed.status).toBe(400);
    } finally {
      await server.stop(true);
    }

    expect(handler).toHaveBeenCalledOnce();
  });

  it("rejects an oversized declared request before invoking the Fetch handler", async () => {
    const handler = vi.fn(() => new Response("unreachable"));
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: 4,
      fetch: handler,
    });

    try {
      const response = await rawRequest(new URL("/declared", server.url), {
        headers: { "content-length": "5" },
      });

      expect(response).toEqual({ body: "Request body too large", status: 413 });
      expect(handler).not.toHaveBeenCalled();
    } finally {
      await server.stop(true);
    }
  });

  it("stops buffering and rejects an oversized chunked request", async () => {
    const handler = vi.fn(() => new Response("unreachable"));
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: 4,
      fetch: handler,
    });

    try {
      const response = await rawRequest(new URL("/chunked", server.url), {
        chunks: ["1234", "5"],
      });

      expect(response).toEqual({ body: "Request body too large", status: 413 });
      expect(handler).not.toHaveBeenCalled();
    } finally {
      await server.stop(true);
    }
  });

  it.each(["GET", "HEAD"] as const)(
    "rejects an oversized declared %s body before invoking the Fetch handler",
    async (method) => {
      const handler = vi.fn(() => new Response(null, { status: 204 }));
      const server = await nodeServe({
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: 4,
        fetch: handler,
      });

      try {
        const response = await rawRequest(new URL("/declared", server.url), {
          method,
          headers: { "content-length": "5" },
        });

        expect(response.status).toBe(413);
        expect(handler).not.toHaveBeenCalled();
      } finally {
        await server.stop(true);
      }
    },
  );

  it.each(["GET", "HEAD"] as const)(
    "rejects an oversized chunked %s body before invoking the Fetch handler",
    async (method) => {
      const handler = vi.fn(() => new Response(null, { status: 204 }));
      const server = await nodeServe({
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: 4,
        fetch: handler,
      });

      try {
        const response = await rawRequest(new URL("/chunked", server.url), {
          method,
          headers: { "transfer-encoding": "chunked" },
          chunks: ["1234", "5"],
        });

        expect(response.status).toBe(413);
        expect(handler).not.toHaveBeenCalled();
      } finally {
        await server.stop(true);
      }
    },
  );

  it.each(["GET", "HEAD"] as const)("dispatches a bodyless %s request safely", async (method) => {
    const handler = vi.fn((request: Request) => {
      expect(request.body).toBeNull();
      return new Response(null, { status: 204 });
    });
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: 4,
      fetch: handler,
    });

    try {
      const response = await rawRequest(new URL("/safe", server.url), { method });

      expect(response.status).toBe(204);
      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0]?.[0]).toMatchObject({ method });
    } finally {
      await server.stop(true);
    }
  });

  it("defaults the outer transport ceiling above the JSON route limit", async () => {
    const payload = "x".repeat(1_100_000);
    const handler = vi.fn(() => new Response("ok"));
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: handler,
    });

    try {
      const response = await fetch(new URL("/attachment", server.url), {
        method: "POST",
        body: payload,
      });
      expect(response.status).toBe(200);
      expect(handler).toHaveBeenCalledOnce();
    } finally {
      await server.stop(true);
    }

    const jsonLimited = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      fetch: vi.fn(() => new Response("unreachable")),
    });

    try {
      const rejected = await rawRequest(new URL("/attachment", jsonLimited.url), {
        headers: { "content-length": String(Buffer.byteLength(payload, "utf8")) },
      });
      expect(rejected.status).toBe(413);
    } finally {
      await jsonLimited.stop(true);
    }

    expect(MAX_FOLDERLESS_ATTACHMENT_BYTES).toBeGreaterThan(MAX_JSON_REQUEST_BODY_SIZE);
  });

  it("admits the inclusive Code save ceiling without reducing the Chat attachment ceiling", async () => {
    const handler = vi.fn(async (request: Request) =>
      Response.json({ byteLength: (await request.arrayBuffer()).byteLength }),
    );
    const server = await nodeServe({ hostname: "127.0.0.1", port: 0, fetch: handler });

    try {
      const response = await fetch(new URL("/api/code/files/content", server.url), {
        method: "PUT",
        body: new Uint8Array(MAX_CODE_FILE_BODY_SIZE),
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ byteLength: MAX_CODE_FILE_BODY_SIZE });
      expect(handler).toHaveBeenCalledOnce();
      expect(MAX_FOLDERLESS_ATTACHMENT_BYTES).toBeGreaterThan(MAX_CODE_FILE_BODY_SIZE);
    } finally {
      await server.stop(true);
    }
  });

  it("streams response bodies with backpressure instead of buffering", async () => {
    let releaseSecondChunk: (() => void) | undefined;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode("chunk-1"));
              await secondChunkGate;
              controller.enqueue(new TextEncoder().encode("chunk-2"));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/plain" } },
        ),
    });

    try {
      const response = await fetch(new URL("/stream", server.url));
      const reader = response.body?.getReader();
      const first = await reader!.read();
      expect(new TextDecoder().decode(first.value)).toBe("chunk-1");
      releaseSecondChunk?.();
      const second = await reader!.read();
      expect(new TextDecoder().decode(second.value)).toBe("chunk-2");
    } finally {
      await server.stop(true);
    }
  });

  it("stops cleanly while a response stream is waiting on drain", async () => {
    let releaseSecondChunk: (() => void) | undefined;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode("x".repeat(256 * 1024)));
              await secondChunkGate;
              controller.enqueue(new TextEncoder().encode("tail"));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/plain" } },
        ),
    });

    try {
      const responsePromise = fetch(new URL("/drain-stop", server.url));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await expect(server.stop(true)).resolves.toBeUndefined();
      releaseSecondChunk?.();
      await responsePromise.catch(() => undefined);
    } finally {
      await server.stop(true);
    }
  });

  it("cancels active response readers when the server stops", async () => {
    let readerCancelled = false;
    const reading = Promise.withResolvers<void>();
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream(
            {
              async pull(controller) {
                reading.resolve();
                await new Promise((resolve) => setTimeout(resolve, 1_000));
                controller.enqueue(new Uint8Array([1]));
              },
              cancel() {
                readerCancelled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          { status: 200 },
        ),
    });

    try {
      const responsePromise = fetch(new URL("/cancel", server.url));
      await untilReading(reading.promise, responsePromise);
      await server.stop(true);
      await responsePromise.catch(() => undefined);
      expect(readerCancelled).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  it("keeps active response ownership isolated between server instances", async () => {
    let firstCancelled = false;
    let secondCancelled = false;
    // With a high-water mark of zero, a stream's first pull happens only once the
    // server is reading the body. Waiting for it, rather than a fixed delay,
    // guarantees each response is active before a server stops. A 25 ms delay
    // was not enough on a busy CI runner: the first request had not been read
    // when its server stopped.
    const makeStream = (cancelled: () => void, reading: () => void) =>
      new ReadableStream<Uint8Array>(
        {
          async pull() {
            reading();
            await new Promise(() => undefined);
          },
          cancel: cancelled,
        },
        { highWaterMark: 0 },
      );
    const firstReading = Promise.withResolvers<void>();
    const secondReading = Promise.withResolvers<void>();
    const first = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(makeStream(() => (firstCancelled = true), firstReading.resolve)),
    });
    const second = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(makeStream(() => (secondCancelled = true), secondReading.resolve)),
    });

    try {
      const firstResponse = fetch(new URL("/owned", first.url));
      const secondResponse = fetch(new URL("/owned", second.url));
      await untilReading(
        Promise.all([firstReading.promise, secondReading.promise]),
        firstResponse,
        secondResponse,
      );

      await first.stop(true);
      await firstResponse.catch(() => undefined);
      expect(firstCancelled).toBe(true);
      expect(secondCancelled).toBe(false);

      await second.stop(true);
      await secondResponse.catch(() => undefined);
      expect(secondCancelled).toBe(true);
    } finally {
      await first.stop(true);
      await second.stop(true);
    }
  });

  it("derives loopback request facts from the accepted socket and forwards them", async () => {
    const captured: RequestTransportFacts[] = [];
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, facts) => {
        captured.push(facts!);
        return new Response(null, { status: 204 });
      },
    });

    try {
      await fetch(new URL("/facts", server.url));
    } finally {
      await server.stop(true);
    }

    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      listenerTrust: "loopback",
      sourceClass: "loopback",
    });
    expect(captured[0]?.sourceKey).toHaveLength(64);
  });

  it("derives remote listener facts when listenerTrust is remote", async () => {
    const captured: RequestTransportFacts[] = [];
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      listenerTrust: "remote",
      fetch: (request, facts) => {
        captured.push(facts!);
        return new Response(null, { status: 204 });
      },
    });

    try {
      await fetch(new URL("/facts", server.url));
    } finally {
      await server.stop(true);
    }

    expect(captured).toHaveLength(1);
    expect(captured[0]?.listenerTrust).toBe("remote");
    // Loopback peer over a remote-classified listener still classifies as loopback.
    expect(captured[0]?.sourceClass).toBe("loopback");
  });

  it("ignores forwarded identity headers when deriving trusted facts", async () => {
    const expected = deriveTransportFactsFromPeer({
      peerAddress: "127.0.0.1",
      listenerTrust: "loopback",
    });
    const captured: RequestTransportFacts[] = [];
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (_request, facts) => {
        captured.push(facts!);
        return new Response(null, { status: 204 });
      },
    });

    try {
      await fetch(new URL("/facts", server.url), {
        headers: {
          "x-forwarded-for": "8.8.8.8",
          "x-real-ip": "8.8.8.8",
          forwarded: "for=8.8.8.8",
          "x-forwarded-client-cert": "spki=abc",
        },
      });
    } finally {
      await server.stop(true);
    }

    expect(captured).toHaveLength(1);
    expect(captured[0]?.sourceKey).toBe(expected.sourceKey);
    expect(captured[0]?.sourceClass).toBe("loopback");
  });

  it("HEAD requests cannot pin all 32 product concurrency slots", async () => {
    // This is an end-to-end regression: a handler that returns a non-null body
    // for a HEAD request must not leak the response body reader or hold the
    // admission slot. The nodeServe bridge must cancel/destroy the unused body.
    const admission = createRemoteAdmissionPolicy({
      limits: { productConcurrentPerListener: 32 },
    });
    const boundary = createRemoteBoundaryFetch({
      // Handler returns a streaming body even for HEAD (a misbehaving handler).
      fetch: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("body-that-head-discards"));
              controller.close();
            },
          }),
          { status: 200 },
        ),
      admission,
    });
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      listenerTrust: "remote",
      fetch: boundary,
    });

    try {
      // Fire 40 HEAD requests (more than the 32-slot limit).
      for (let i = 0; i < 40; i++) {
        const response = await fetch(new URL(`/api/chat/head-${i}`, server.url), {
          method: "HEAD",
        });
        expect(response.status).toBe(200);
      }
      // If HEAD leaked bodies, admission would be pinned at 32 and subsequent
      // requests would get 429. A GET should still be admitted.
      const getResponse = await fetch(new URL("/api/chat/after-head", server.url), {
        method: "GET",
      });
      expect(getResponse.status).toBe(200);
      expect(admission.counts().productConcurrentListener).toBe(0);
    } finally {
      await server.stop(true);
    }
  });

  it("normalizes IPv4-mapped dual-stack peer addresses to plain IPv4", async () => {
    // On a dual-stack :: listener, Node reports peer addresses as ::ffff:127.0.0.1.
    // The facts derivation must strip the mapped prefix so Node and Bun agree.
    // This test binds on :: (IPv6 dual-stack) and connects from 127.0.0.1.
    const captured: RequestTransportFacts[] = [];
    let server: Awaited<ReturnType<typeof nodeServe>> | undefined;
    let dualStackSupported = true;
    try {
      server = await nodeServe({
        hostname: "::",
        port: 0,
        fetch: (_request, facts) => {
          captured.push(facts!);
          return new Response(null, { status: 204 });
        },
      });
    } catch {
      // Some environments don't support dual-stack :: binding; skip gracefully.
      dualStackSupported = false;
    }

    if (!dualStackSupported || server === undefined) {
      // Record the exact skip reason so a silently-broken dual-stack path is visible.
      console.log(
        "[nodeServe dual-stack smoke] skipped: :: bind not supported in this environment",
      );
      return;
    }

    try {
      // Once the server exists, fetch/handler/assertion failures must fail the test.
      await fetch(new URL("/dual-stack", server.url));
      expect(captured).toHaveLength(1);
      // The peer must be classified as loopback (not unknown) despite the
      // ::ffff: prefix.
      expect(captured[0]?.sourceClass).toBe("loopback");
      expect(captured[0]?.sourceKey).toHaveLength(64);
    } finally {
      await server.stop(true);
    }
  });

  it("switches a connection to a WebSocket only when the route accepts the upgrade", async () => {
    const pages: WebSocketPeer[] = [];
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (incoming) => {
        if (new URL(incoming.url).pathname !== "/echo") {
          return new Response("not here", { status: 404 });
        }
        return acceptWebSocketUpgrade(
          {
            protocol: "echo",
            cancel: () => undefined,
            open: (page) => {
              pages.push(page);
              return { message: (message) => page.send(message), closed: () => undefined };
            },
          },
          {},
        );
      },
    });
    try {
      const url = new URL("/echo", server.url);
      url.protocol = "ws:";
      const socket = new WebSocket(url, ["echo", "other"]);
      socket.binaryType = "arraybuffer";
      const received: unknown[] = [];
      socket.addEventListener("message", (event) => received.push(event.data));
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve);
        socket.addEventListener("error", reject);
      });
      expect(socket.protocol).toBe("echo");
      socket.send("hello");
      socket.send(Uint8Array.from([7, 8]));
      await vi.waitFor(() => expect(received).toHaveLength(2));
      expect(received[0]).toBe("hello");
      expect(Array.from(new Uint8Array(received[1] as ArrayBuffer))).toEqual([7, 8]);

      const closed = new Promise<number>((resolve) =>
        socket.addEventListener("close", (event) => resolve(event.code)),
      );
      pages[0]?.close(1008, "The grant for this server closed.");
      expect(await closed).toBe(1008);

      // A route that does not accept the upgrade answers as it always does.
      const refused = await rawRequest(new URL("/elsewhere", server.url), {
        method: "GET",
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
        },
      });
      expect(refused).toEqual({ body: "not here", status: 404 });
    } finally {
      await server.stop(true);
    }
  });

  it("closes a relayed WebSocket whose page sends a message over the cap with 1009", async () => {
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        acceptWebSocketUpgrade(
          {
            protocol: undefined,
            cancel: () => undefined,
            open: () => ({ message: () => undefined, closed: () => undefined }),
          },
          {},
        ),
    });
    try {
      const url = new URL("/", server.url);
      url.protocol = "ws:";
      const socket = new WebSocket(url);
      await new Promise((resolve) => socket.addEventListener("open", resolve));
      const closed = new Promise<number>((resolve) =>
        socket.addEventListener("close", (event) => resolve(event.code)),
      );
      socket.send(new Uint8Array(WEBSOCKET_RELAY_MAX_MESSAGE_BYTES + 1));
      expect(await closed).toBe(1009);
    } finally {
      await server.stop(true);
    }
  });
});

it("closes an old preview's HTTP stream without sending more bytes and refuses an upgrade on the wire", async () => {
  const store = new WindowAuthorityStore(undefined, { worktreePreviewEnabled: true });
  const windowId = decodeWindowId("00000000-0000-4000-8000-000000000595");
  const token = () => randomBytes(32).toString("base64url");
  const capability = token();
  const rendererIdentity = token();
  const origin = "octant-worktree://" + "a0".repeat(24);
  store.register({
    windowId,
    capability,
    rendererIdentity,
    now: Date.now(),
    profile: { rendererGeneration: 1, expectedOrigin: origin, previewProfile: true },
  });
  const headers = {
    origin,
    "x-octant-window-capability": capability,
    "x-octant-renderer-identity": rendererIdentity,
  };
  const stopped = vi.fn();
  const dispatch = vi.fn(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("data: ready\n\n"));
          },
          cancel: stopped,
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  const server = await nodeServe({
    hostname: "127.0.0.1",
    port: 0,
    fetch: createWorktreePreviewGateway(store, undefined)(dispatch),
  });
  try {
    const url = new URL("/api/machine/changes?afterSequence=0", server.url);
    const upgrade = await rawRequest(url, {
      method: "GET",
      headers: {
        ...headers,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
      },
    });
    expect(upgrade.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
    const response = await fetch(url, { headers });
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    if (response.body === null) throw new Error("Missing event stream.");
    const reader = response.body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: ready\n\n");
    const pending = reader.read();
    store.rotateRenderer({
      windowId,
      expectedGeneration: 1,
      newCapability: token(),
      newRendererIdentity: token(),
      newExpectedOrigin: null,
      previewProfile: false,
      now: Date.now(),
    });
    expect(stopped).toHaveBeenCalledOnce();
    await expect(pending).rejects.toThrow();
  } finally {
    await server.stop(true);
  }
});

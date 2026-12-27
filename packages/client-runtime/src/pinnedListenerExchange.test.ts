import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  createExchangeListenerFetch,
  createExchangeListenerUpgrade,
  listenerHeaderLines,
  type PinnedListenerExchangeOpening,
  type PinnedListenerExchangePort,
  type PinnedListenerExchangeRequest,
} from "./pinnedListenerExchange";
import { createRelayFallbackFetch } from "./pairedHostRelay";
import {
  ListenerTrustRefused,
  ListenerUnreachable,
  type ListenerOriginTrust,
} from "./remoteListenerTrust";

const ORIGIN = "https://100.101.102.103:8443";
const PIN = `sha256-${Buffer.alloc(32, 1).toString("base64url")}`;
const OTHER_PIN = `sha256-${Buffer.alloc(32, 2).toString("base64url")}`;
const PINNED: ListenerOriginTrust = { current: { kind: "pinned", pin: PIN } };

function reply(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "latin1"));
}

/**
 * An exchange that answers as a listener serving `served` would, recording
 * what was written. The reply arrives three bytes at a time, so framing that
 * assumed one read would fail.
 */
function listener(input: {
  readonly served: string;
  readonly response?: Uint8Array;
  readonly addresses?: ReadonlyArray<string>;
}) {
  const sent: PinnedListenerExchangeRequest[] = [];
  const closed = vi.fn();
  const port: PinnedListenerExchangePort = {
    resolve: vi.fn(async () => input.addresses ?? []),
    open: vi.fn(async (request): Promise<PinnedListenerExchangeOpening> => {
      if (!request.pins.includes(input.served)) {
        return { status: "refused", servedPin: input.served };
      }
      sent.push(request);
      const bytes =
        input.response ??
        reply(
          'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{"ok":true}',
        );
      let offset = 0;
      return {
        status: "opened",
        servedPin: input.served,
        read: async () => {
          if (offset >= bytes.byteLength) return { status: "end" };
          const chunk = bytes.subarray(offset, offset + 3);
          offset += chunk.byteLength;
          return { status: "data", chunk };
        },
        close: closed,
      };
    }),
  };
  return { port, sent, closed };
}

async function refusalOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ListenerTrustRefused) return error.reason;
    throw error;
  }
  return undefined;
}

describe("a listener fetch over the phone's pinned exchange", () => {
  it("refuses a listener serving another key, and writes no request", async () => {
    const host = listener({ served: OTHER_PIN });
    const fetch = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port });

    await expect(refusalOf(fetch(`${ORIGIN}/api/remote/hello`))).resolves.toBe("pin-mismatch");
    expect(host.sent).toEqual([]);
  });

  it("sends a framed request only to the judged address under the pinned key, and reads the reply", async () => {
    const host = listener({ served: PIN });
    const fetch = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port });

    const response = await fetch(`${ORIGIN}/api/remote/pairing/claim?x=1`, {
      method: "POST",
      headers: { "content-type": "application/json", host: "evil.example", connection: "upgrade" },
      body: '{"label":"Ada’s phone"}',
    });

    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(host.sent).toHaveLength(1);
    const sent = host.sent[0];
    expect(sent).toMatchObject({
      address: "100.101.102.103",
      port: 8443,
      serverName: undefined,
      pins: [PIN],
    });
    const text = Buffer.from(sent?.request ?? new Uint8Array()).toString("utf8");
    expect(text).toBe(
      [
        "POST /api/remote/pairing/claim?x=1 HTTP/1.1",
        "Host: 100.101.102.103:8443",
        "content-type: application/json",
        "Connection: close",
        `Content-Length: ${Buffer.byteLength('{"label":"Ada’s phone"}')}`,
        "",
        '{"label":"Ada’s phone"}',
      ].join("\r\n"),
    );
    expect(host.port.resolve).not.toHaveBeenCalled();
  });

  it("carries a header's bytes both ways unchanged, and a wider character as UTF-8", async () => {
    const response = reply(
      "HTTP/1.1 200 OK\r\nX-Bytes: \u0085\u009b\u00f8\r\nContent-Length: 0\r\n\r\n",
    );
    const host = listener({ served: PIN, response });
    const fetch = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port });
    // `Århus` in UTF-8, one character a byte, as a page's cookie arrives.
    const cookie = Buffer.from("city=Århus").toString("latin1");
    const answer = await fetch(`${ORIGIN}/sø?q=日`, { headers: { cookie } });
    expect(answer.headers.get("x-bytes")).toBe("\u0085\u009b\u00f8");
    const sent = Buffer.from(host.sent[0]?.request ?? []).toString("utf8");
    expect(sent).toContain("GET /s%C3%B8?q=%E6%97%A5 HTTP/1.1\r\n");
    expect(sent).toContain("cookie: city=Århus\r\n");
  });

  it("never asks the exchange to reach an origin with no pin, and never uses the platform fetch", async () => {
    const host = listener({ served: PIN });
    const platformFetch = vi.spyOn(globalThis, "fetch");
    try {
      const fetch = createExchangeListenerFetch({
        origin: ORIGIN,
        trust: { current: { kind: "platform" } },
        port: host.port,
      });

      await expect(refusalOf(fetch(`${ORIGIN}/api/remote/hello`))).resolves.toBe(
        "platform-untrusted",
      );
      expect(host.port.open).not.toHaveBeenCalled();
      expect(platformFetch).not.toHaveBeenCalled();
    } finally {
      platformFetch.mockRestore();
    }
  });

  it("says a newer Octant is needed for a pin naming another hash, without connecting", async () => {
    const host = listener({ served: PIN });
    const fetch = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: { current: { kind: "pinned", pin: "sha512-AAAA" } },
      port: host.port,
    });

    await expect(refusalOf(fetch(`${ORIGIN}/`))).resolves.toBe("newer-version");
    expect(host.port.open).not.toHaveBeenCalled();
  });

  it("refuses a name that resolves to any public address before dialling", async () => {
    const host = listener({ served: PIN, addresses: ["100.101.102.103", "203.0.113.7"] });
    const fetch = createExchangeListenerFetch({
      origin: "https://studio.tail1234.ts.net:8443",
      trust: PINNED,
      port: host.port,
    });

    await expect(refusalOf(fetch("https://studio.tail1234.ts.net:8443/"))).resolves.toBe(
      "not-private-address",
    );
    expect(host.port.open).not.toHaveBeenCalled();
  });

  it.each([
    { name: "no longer resolves", addresses: [], relays: 1 },
    { name: "resolves to a public address", addresses: ["203.0.113.7"], relays: 0 },
  ])("uses the hub's relay only when it must: a name that $name", async (row) => {
    const named = "https://studio.tail1234.ts.net:8443";
    const host = listener({ served: PIN, addresses: row.addresses });
    const relayed = vi.fn(async () => new Response("through the hub"));
    const direct = createExchangeListenerFetch({ origin: named, trust: PINNED, port: host.port });
    const fetch = createRelayFallbackFetch({
      direct,
      lookHome: (signal) => direct(`${named}/health`, { signal }),
      relays: () => [relayed],
    });

    const answer = fetch(`${named}/api/work/turns`, { method: "POST", body: "{}" });

    if (row.relays === 1) await expect((await answer).text()).resolves.toBe("through the hub");
    else await expect(refusalOf(answer)).resolves.toBe("not-private-address");
    expect(relayed).toHaveBeenCalledTimes(row.relays);
    expect(host.port.open).not.toHaveBeenCalled();
  });

  it("says which stage stopped a listener it could not reach", async () => {
    const named = "https://studio.tail1234.ts.net:8443";
    const gone = listener({ served: PIN, addresses: [] });
    const unresolved = createExchangeListenerFetch({
      origin: named,
      trust: PINNED,
      port: gone.port,
    });
    const attempt = unresolved(`${named}/api/remote/hello`);
    await expect(attempt).rejects.toBeInstanceOf(ListenerUnreachable);
    await expect(attempt).rejects.toMatchObject({ stage: "address" });

    const silent: PinnedListenerExchangePort = {
      resolve: async () => ["100.101.102.103"],
      open: async () => ({ status: "failed", reason: "unreachable" }),
    };
    const direct = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: silent });
    await expect(direct(`${ORIGIN}/api/remote/hello`)).rejects.toMatchObject({ stage: "reach" });
    const relayed = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: PINNED,
      port: silent,
      throughRelay: true,
    });
    await expect(relayed(`${ORIGIN}/api/remote/hello`)).rejects.toMatchObject({ stage: "relay" });

    const refused = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: PINNED,
      port: listener({ served: OTHER_PIN }).port,
    });
    await expect(refused(`${ORIGIN}/api/remote/hello`)).rejects.toMatchObject({
      stage: "certificate",
    });
  });

  it("dials the resolved private address for a named origin and sends no name for the handshake", async () => {
    const host = listener({ served: PIN, addresses: ["100.101.102.103"] });
    const fetch = createExchangeListenerFetch({
      origin: "https://studio.tail1234.ts.net:8443",
      trust: PINNED,
      port: host.port,
    });

    await fetch("https://studio.tail1234.ts.net:8443/api/remote/hello");

    expect(host.sent[0]).toMatchObject({ address: "100.101.102.103", serverName: undefined });
  });

  it("accepts a staged key only inside its window", async () => {
    const now = Date.parse("2026-10-15T12:00:00.000Z");
    const staged = (until: string): ListenerOriginTrust => ({
      current: { kind: "pinned", pin: PIN },
      staged: { trust: { kind: "pinned", pin: OTHER_PIN }, until },
    });
    const live = listener({ served: OTHER_PIN });
    const ended = listener({ served: OTHER_PIN });

    await createExchangeListenerFetch({
      origin: ORIGIN,
      trust: staged("2026-10-20T12:00:00.000Z"),
      port: live.port,
      now: () => now,
    })(`${ORIGIN}/`);
    const refused = refusalOf(
      createExchangeListenerFetch({
        origin: ORIGIN,
        trust: staged("2026-10-15T11:00:00.000Z"),
        port: ended.port,
        now: () => now,
      })(`${ORIGIN}/`),
    );

    expect(live.sent.filter((request) => request.request.byteLength > 0)).toHaveLength(1);
    await expect(refused).resolves.toBe("pin-mismatch");
  });

  it("holds all HTTP bytes until staged promotion is saved and then pins only the proved key", async () => {
    const host = listener({ served: OTHER_PIN });
    let release: () => void = () => undefined;
    const saved = new Promise<void>((resolve) => {
      release = resolve;
    });
    const now = Date.now();
    const onTrust = vi.fn(async () => saved);
    const fetch = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: {
        ...PINNED,
        staged: {
          trust: { kind: "pinned", pin: OTHER_PIN },
          until: new Date(now + 60_000).toISOString(),
        },
      },
      port: host.port,
      now: () => now,
      onTrust,
    });
    const response = fetch(`${ORIGIN}/api/remote/auth/session`, {
      method: "POST",
      body: "fixture-proof",
    });
    await vi.waitFor(() => expect(onTrust).toHaveBeenCalledOnce());
    expect(host.sent.every((request) => request.request.byteLength === 0)).toBe(true);
    expect(host.closed).toHaveBeenCalledOnce();
    release();
    await (await response).text();
    const requests = host.sent.filter((request) => request.request.byteLength > 0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.pins).toEqual([OTHER_PIN]);
  });

  it("refuses a key changed between promotion preflight and the actual request without sending HTTP", async () => {
    const probe = listener({ served: OTHER_PIN });
    const changed = listener({ served: PIN });
    let opened = 0;
    const fetch = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: {
        ...PINNED,
        staged: {
          trust: { kind: "pinned", pin: OTHER_PIN },
          until: new Date(Date.now() + 60_000).toISOString(),
        },
      },
      port: {
        ...probe.port,
        open: (request) => (++opened === 1 ? probe.port : changed.port).open(request),
      },
    });
    await expect(
      fetch(`${ORIGIN}/api/remote/auth/session`, { method: "POST", body: "fixture-proof" }),
    ).rejects.toMatchObject({ reason: "pin-mismatch" });
    expect(probe.sent.every((request) => request.request.byteLength === 0)).toBe(true);
    expect(changed.sent).toEqual([]);
  });

  it("refuses a URL on another origin", async () => {
    const host = listener({ served: PIN });
    const fetch = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port });

    await expect(fetch("https://100.101.102.103:8444/")).rejects.toBeInstanceOf(TypeError);
    await expect(fetch(`${ORIGIN}.evil.example/`)).rejects.toBeInstanceOf(TypeError);
    expect(host.port.open).not.toHaveBeenCalled();
  });

  it("reads a chunked reply and hands a redirect back without following it", async () => {
    const chunked = listener({
      served: PIN,
      response: reply(
        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n",
      ),
    });
    const redirect = listener({
      served: PIN,
      response: reply(
        "HTTP/1.1 302 Found\r\nLocation: https://203.0.113.7/\r\nContent-Length: 0\r\n\r\n",
      ),
    });

    const text = await createExchangeListenerFetch({
      origin: ORIGIN,
      trust: PINNED,
      port: chunked.port,
    })(`${ORIGIN}/`).then((response) => response.text());
    const moved = await createExchangeListenerFetch({
      origin: ORIGIN,
      trust: PINNED,
      port: redirect.port,
    })(`${ORIGIN}/`);

    expect(text).toBe("Wikipedia");
    expect(moved.status).toBe(302);
    expect(redirect.port.open).toHaveBeenCalledTimes(1);
  });

  it("refuses a reply cut short rather than reading part of it as the whole", async () => {
    const short = listener({
      served: PIN,
      response: reply('HTTP/1.1 200 OK\r\nContent-Length: 20\r\n\r\n{"ok":'),
    });
    const brokenChunks = listener({
      served: PIN,
      response: reply("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\nWiki"),
    });

    for (const host of [short, brokenChunks]) {
      const response = await createExchangeListenerFetch({
        origin: ORIGIN,
        trust: PINNED,
        port: host.port,
      })(`${ORIGIN}/`);
      await expect(response.text()).rejects.toThrow(
        "The listener sent a reply Octant cannot read.",
      );
    }
  });

  it("delivers a streamed reply's lines as they arrive, before the listener ends it, and closes on abort", async () => {
    const controller = new AbortController();
    const pending: Array<
      (read: { status: "data"; chunk: Uint8Array } | { status: "end" }) => void
    > = [];
    const queued: Array<{ status: "data"; chunk: Uint8Array } | { status: "end" }> = [
      {
        status: "data",
        chunk: reply(
          "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n",
        ),
      },
      { status: "data", chunk: reply('a\r\n{"seq":1}\n\r\n') },
    ];
    const close = vi.fn(() => {
      for (const resolve of pending.splice(0)) resolve({ status: "end" });
    });
    const port: PinnedListenerExchangePort = {
      resolve: vi.fn(async () => []),
      open: async () => ({
        status: "opened",
        servedPin: PIN,
        read: () =>
          new Promise((resolve) => {
            const next = queued.shift();
            if (next === undefined) pending.push(resolve);
            else resolve(next);
          }),
        close,
      }),
    };

    const response = await createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port })(
      `${ORIGIN}/api/chat/threads/t/events`,
      { signal: controller.signal },
    );
    const reader = response.body?.getReader();
    const first = await reader?.read();

    expect(Buffer.from(first?.value ?? new Uint8Array()).toString("utf8")).toBe('{"seq":1}\n');
    expect(close).not.toHaveBeenCalled();
    const second = reader?.read();
    controller.abort();
    await expect(second).rejects.toBeDefined();
    expect(close).toHaveBeenCalled();
  });

  it("stops before the exchange opens when the request is aborted while the name resolves", async () => {
    const host = listener({ served: PIN });
    const controller = new AbortController();
    const port: PinnedListenerExchangePort = {
      ...host.port,
      resolve: async () => {
        controller.abort();
        return ["100.101.102.103"];
      },
    };

    await expect(
      createExchangeListenerFetch({
        origin: "https://studio.tail1234.ts.net:8443",
        trust: PINNED,
        port,
      })("https://studio.tail1234.ts.net:8443/api/remote/pairing", {
        method: "POST",
        body: "{}",
        signal: controller.signal,
      }),
    ).rejects.toBeDefined();
    expect(host.port.open).not.toHaveBeenCalled();
  });

  it("stops before connecting when the request was already aborted", async () => {
    const host = listener({ served: PIN });
    const controller = new AbortController();
    controller.abort();

    await expect(
      createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port })(
        `${ORIGIN}/`,
        {
          signal: controller.signal,
        },
      ),
    ).rejects.toBeDefined();
    expect(host.port.open).not.toHaveBeenCalled();
  });
});

describe("an answer a computer packed for the way through a relay", () => {
  const text = JSON.stringify({ lines: new Array(500).fill("one line and another") });
  const packedReply = (body: Buffer, packing = "gzip") =>
    new Uint8Array(
      Buffer.concat([
        Buffer.from(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nOctant-Relay-Packing: ${packing}\r\nContent-Length: ${body.byteLength}\r\n\r\n`,
        ),
        body,
      ]),
    );
  const through = (response: Uint8Array) => {
    const host = listener({ served: PIN, response });
    const fetch = createExchangeListenerFetch({
      origin: ORIGIN,
      trust: PINNED,
      port: host.port,
      throughRelay: true,
    });
    return { ...host, get: () => fetch(`${ORIGIN}/api/thread-list`) };
  };

  it("is asked for and read as any other, without a word of it left in its headers", async () => {
    const { get, sent } = through(packedReply(gzipSync(text)));
    const response = await get();
    expect(await response.text()).toBe(text);
    expect(response.headers.get("octant-relay-packing")).toBeNull();
    expect(response.headers.get("content-length")).toBeNull();
    expect(Buffer.from(sent[0]?.request ?? []).toString()).toContain(
      "\r\noctant-relay-packing: gzip\r\n",
    );
  });

  it("is not asked for at home", async () => {
    const host = listener({ served: PIN });
    const fetch = createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port: host.port });
    await (await fetch(`${ORIGIN}/api/thread-list`)).text();
    expect(Buffer.from(host.sent[0]?.request ?? []).toString()).not.toContain("relay-packing");
  });

  it("fails when it is damaged, too large, or packed in a way this app does not know", async () => {
    const damaged = gzipSync(text);
    damaged[damaged.length - 1] = 7;
    await expect((await through(packedReply(damaged)).get()).text()).rejects.toThrow(TypeError);
    const large = gzipSync(Buffer.alloc(4 * 1024 * 1024 + 1));
    await expect((await through(packedReply(large)).get()).text()).rejects.toThrow(TypeError);
    await expect(through(packedReply(gzipSync(text), "br")).get()).rejects.toThrow(TypeError);
  });
});

describe("a WebSocket upgrade over the phone's pinned exchange", () => {
  const SWITCHED = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n";

  function upgradable(input: Parameters<typeof listener>[0], canSend = true) {
    const fake = listener(input);
    const wrote: string[] = [];
    const send = vi.fn(async (bytes: Uint8Array) => {
      wrote.push(Buffer.from(bytes).toString("latin1"));
      return true;
    });
    const port: PinnedListenerExchangePort = {
      ...fake.port,
      open: async (request) => {
        const opening = await fake.port.open(request);
        return opening.status === "opened" && canSend ? { ...opening, send } : opening;
      },
    };
    let trust = PINNED;
    const upgrade = createExchangeListenerUpgrade({ origin: ORIGIN, trust: () => trust, port });
    return {
      ...fake,
      send,
      wrote,
      upgrade,
      setTrust: (next: ListenerOriginTrust) => {
        trust = next;
      },
    };
  }

  it("asks as written under the pinned key, then carries bytes both ways until it is closed", async () => {
    const { upgrade, sent, wrote, send, closed } = upgradable({
      served: PIN,
      response: reply(`${SWITCHED}first frame`),
    });
    const answer = await upgrade("/hmr?token=1", [
      ["Host", "elsewhere"],
      ["Upgrade", "websocket"],
    ]);
    expect(Buffer.from(sent[0]?.request ?? []).toString("latin1")).toBe(
      "GET /hmr?token=1 HTTP/1.1\r\nHost: 100.101.102.103:8443\r\nUpgrade: websocket\r\n\r\n",
    );
    expect(sent[0]).toMatchObject({ address: "100.101.102.103", port: 8443, pins: [PIN] });
    if (answer.status !== "switched") throw new Error("not switched");
    expect(answer.headers).toEqual([["Upgrade", "websocket"]]);
    let received = "";
    for (let chunk = await answer.socket.read(); chunk; chunk = await answer.socket.read()) {
      received += Buffer.from(chunk).toString("latin1");
    }
    expect(received).toBe("first frame");
    await expect(answer.socket.write(reply("back"))).resolves.toBe(true);
    expect(wrote).toEqual(["back"]);
    answer.socket.close();
    expect(closed).toHaveBeenCalled();
    await expect(answer.socket.write(reply("late"))).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("hands back a refusal as the answer it is", async () => {
    const { upgrade, closed } = upgradable({
      served: PIN,
      response: reply("HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\n\r\nno"),
    });
    const answer = await upgrade("/hmr", []);
    if (answer.status !== "answered") throw new Error("switched");
    expect(answer.response.status).toBe(403);
    await expect(answer.response.text()).resolves.toBe("no");
    expect(closed).toHaveBeenCalled();
  });

  it("sends nothing to a listener with another key, and none under a key not yet taken up", async () => {
    const other = upgradable({ served: OTHER_PIN });
    await expect(refusalOf(other.upgrade("/hmr", []))).resolves.toBe("pin-mismatch");
    other.setTrust({
      ...PINNED,
      staged: {
        trust: { kind: "pinned", pin: OTHER_PIN },
        until: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    await expect(refusalOf(other.upgrade("/hmr", []))).resolves.toBeDefined();
    expect(other.sent).toEqual([]);
  });

  it("closes a connection its module cannot write on, and one the page gave up", async () => {
    const older = upgradable({ served: PIN, response: reply(SWITCHED) }, false);
    await expect(older.upgrade("/hmr", [])).rejects.toThrow(TypeError);
    expect(older.closed).toHaveBeenCalled();

    const left = new AbortController();
    const { upgrade, closed } = upgradable({ served: PIN, response: reply(SWITCHED) });
    const answer = await upgrade("/hmr", [], left.signal);
    expect(answer.status).toBe("switched");
    left.abort();
    expect(closed).toHaveBeenCalled();
  });

  it("refuses a path that would write a line of its own", async () => {
    const { upgrade, sent } = upgradable({ served: PIN });
    await expect(upgrade("/hmr HTTP/1.1\r\nX: y", [])).rejects.toThrow(TypeError);
    await expect(upgrade("https://example.com/", [])).rejects.toThrow(TypeError);
    expect(sent).toEqual([]);
  });
});

it("keeps each cookie a listener set on a line of its own", async () => {
  const { port } = listener({
    served: PIN,
    response: reply(
      "HTTP/1.1 200 OK\r\nSet-Cookie: a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT\r\nSet-Cookie: b=2\r\nContent-Length: 0\r\n\r\n",
    ),
  });
  const response = await createExchangeListenerFetch({ origin: ORIGIN, trust: PINNED, port })(
    `${ORIGIN}/`,
  );
  expect(
    listenerHeaderLines(response)
      .filter(([name]) => name.toLowerCase() === "set-cookie")
      .map(([, value]) => value),
  ).toEqual(["a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT", "b=2"]);
});

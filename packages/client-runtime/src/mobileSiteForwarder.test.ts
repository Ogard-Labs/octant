import { createHash } from "node:crypto";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListenerSocket, ListenerUpgradeAnswer } from "./pinnedListenerExchange";
import { nodeLoopbackPort } from "./loopbackSocket.test-support";
import {
  MOBILE_SITE_MAX_UNPROVEN,
  openMobileSiteForwarder,
  type MobileSiteForwarder,
  type MobileSiteForwarderOptions,
  type MobileSiteHostRequest,
} from "./mobileSiteForwarder";
import type { RemoteServerRelayRequest } from "./remoteServerProxyClient";

const LISTENER = "https://192.168.1.20:9443";
const GRANT = { grantId: `rsg_${"ab".repeat(32)}`, port: 5173 };
const GRANT_PATH = `/api/server-proxy/${GRANT.grantId}`;
const RELAYED = { "x-octant-server-proxy": "relayed" };
const COPY: MobileSiteForwarderOptions["copy"] = {
  notOpened: "not opened here",
  unreadable: "unreadable",
  otherSite: "other site",
  serviceWorker: "no worker",
  download: "no download",
  uploadTooLarge: "too large",
  busy: "busy",
  unreachable: "unreachable",
  serverSilent: "server silent",
  ended: {
    "server-stopped": "server stopped",
    "access-ended": "access ended",
    "port-closed": "port closed",
  },
};

const open: MobileSiteForwarder[] = [];
afterEach(() => {
  for (const forwarder of open.splice(0)) forwarder.stop();
});

async function harness(
  overrides: Partial<MobileSiteForwarderOptions> & {
    readonly answer?: (request: MobileSiteHostRequest) => Response | Promise<Response>;
  } = {},
) {
  const { answer, ...options } = overrides;
  const port = nodeLoopbackPort();
  const sent: MobileSiteHostRequest[] = [];
  const signed: RemoteServerRelayRequest[] = [];
  const onEnded = vi.fn();
  const forwarder = await openMobileSiteForwarder({
    grant: GRANT,
    listenerOrigin: LISTENER,
    listen: port.listen,
    sign: async (request) => {
      signed.push(request);
      return {
        status: "signed",
        headers: {
          cookie: "__Secure-octant-server-proxy-session=proxy-1",
          "x-octant-device-proof": "proof",
          origin: LISTENER,
          "sec-fetch-site": "same-origin",
        },
      };
    },
    sendToHost: async (request) => {
      sent.push(request);
      return (await answer?.(request)) ?? new Response("the page", { headers: RELAYED });
    },
    upgradeToHost: () => Promise.reject(new TypeError("No upgrade was expected.")),
    copy: COPY,
    onEnded,
    ...options,
  });
  if (forwarder === undefined) throw new Error("No port.");
  open.push(forwarder);
  return { forwarder, port, sent, signed, onEnded };
}

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

function ask(
  url: string,
  options: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string | Buffer;
  } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      { method: options.method ?? "GET", headers: options.headers ?? {}, agent: false },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });
}

/** Opens the page as the web view does and gives the cookie it was handed. */
async function enter(forwarder: MobileSiteForwarder, path?: string): Promise<string> {
  const entered = await ask(forwarder.entryUrl(path));
  expect(entered.status).toBe(303);
  return (entered.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
}

describe("the phone's site forwarder", () => {
  it("opens the page once by its address, then answers only the cookie that gave", async () => {
    const { forwarder, sent } = await harness();
    const address = forwarder.entryUrl("/start?tab=1");

    const entered = await ask(address);
    expect(entered.status).toBe(303);
    expect(entered.headers.location).toBe(`${forwarder.pageOrigin}/start?tab=1`);
    expect(entered.headers["set-cookie"]).toEqual([
      expect.stringMatching(
        /^octant-page-access=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict$/,
      ),
    ]);
    expect(entered.headers["referrer-policy"]).toBe("no-referrer");
    const cookie = entered.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";

    await expect(ask(address)).resolves.toMatchObject({ status: 403 });
    await expect(ask(`${forwarder.pageOrigin}/`)).resolves.toMatchObject({
      status: 403,
      body: expect.stringContaining(COPY.notOpened),
    });
    await expect(
      ask(`${forwarder.pageOrigin}/`, {
        headers: { cookie: `octant-page-access=${"0".repeat(64)}` },
      }),
    ).resolves.toMatchObject({ status: 403 });
    expect(sent).toEqual([]);

    await expect(ask(`${forwarder.pageOrigin}/`, { headers: { cookie } })).resolves.toMatchObject({
      status: 200,
      body: "the page",
    });
  });

  it("lets an address that was never used run out", async () => {
    let now = 1_000;
    const { forwarder } = await harness({ now: () => now });
    const address = forwarder.entryUrl();
    now += 60_001;
    await expect(ask(address)).resolves.toMatchObject({ status: 403 });
  });

  it("answers its own address alone, never a name that leads to it", async () => {
    const { forwarder, sent } = await harness();
    const cookie = await enter(forwarder);
    const { port } = new URL(forwarder.pageOrigin);
    for (const host of [`localhost:${port}`, `evil.test:${port}`, "127.0.0.1"]) {
      await expect(
        ask(`${forwarder.pageOrigin}/`, { headers: { cookie, host } }),
      ).resolves.toMatchObject({ status: 404 });
    }
    expect(sent).toEqual([]);
  });

  it("refuses another site's request even when it carries the cookie", async () => {
    const { forwarder, sent } = await harness();
    const cookie = await enter(forwarder);
    for (const headers of [
      { cookie, "sec-fetch-site": "cross-site" },
      { cookie, "sec-fetch-site": "same-site" },
      { cookie, origin: "http://127.0.0.1:1" },
      { cookie, origin: "null" },
    ]) {
      await expect(
        ask(`${forwarder.pageOrigin}/`, { method: "POST", headers, body: "x" }),
      ).resolves.toMatchObject({ status: 403, body: expect.stringContaining(COPY.otherSite) });
    }
    expect(sent).toEqual([]);
  });

  it("signs what it sends, keeps the page's secret on the phone, and carries the page's own cookies", async () => {
    const { forwarder, sent, signed } = await harness();
    const cookie = await enter(forwarder);
    await ask(`${forwarder.pageOrigin}/api/save?b=1`, {
      method: "POST",
      headers: {
        cookie: `${cookie}; sid=1`,
        origin: forwarder.pageOrigin,
        referer: `${forwarder.pageOrigin}/form`,
        "x-octant-device-proof": "forged",
      },
      body: "name=a",
    });

    const digest = createHash("sha256").update("name=a").digest("hex");
    expect(signed).toEqual([
      {
        grantId: GRANT.grantId,
        method: "POST",
        pathQuery: `${GRANT_PATH}/api/save?b=1`,
        bodyDigest: digest,
      },
    ]);
    const request = sent[0];
    expect(request).toMatchObject({ method: "POST", pathQuery: `${GRANT_PATH}/api/save?b=1` });
    expect(Buffer.from(request?.body ?? []).toString()).toBe("name=a");
    const headers = Object.fromEntries(request?.headers ?? []);
    expect(headers).toMatchObject({
      cookie: "sid=1; __Secure-octant-server-proxy-session=proxy-1",
      "x-octant-device-proof": "proof",
      origin: LISTENER,
      referer: `${LISTENER}${GRANT_PATH}/form`,
    });
    expect(JSON.stringify(request?.headers)).not.toContain(cookie);
  });

  it("keeps a path that climbs inside the grant", async () => {
    const { forwarder, signed } = await harness();
    const cookie = await enter(forwarder);
    const { port } = new URL(forwarder.pageOrigin);
    await raw(
      Number(port),
      `GET /a/../../../api/threads HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${cookie}\r\n\r\n`,
    );
    expect(signed.map((each) => each.pathQuery)).toEqual([`${GRANT_PATH}/api/threads`]);
  });

  it("hands each part of an answer on as it comes, with the dev server's redirects and cookies moved to the page", async () => {
    let more: (text: string) => void = () => undefined;
    const { forwarder } = await harness({
      answer: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              more = (text) => controller.enqueue(new TextEncoder().encode(text));
              more("first");
            },
          }),
          {
            headers: [
              ["x-octant-server-proxy", "relayed"],
              ["set-cookie", "a=1; Domain=localhost"],
              ["set-cookie", "b=2, c"],
              ["location", "http://localhost:5173/next"],
              ["content-type", "text/event-stream"],
            ],
          },
        ),
    });
    const cookie = await enter(forwarder);
    const headers = await new Promise<IncomingHttpHeaders>((resolve, reject) => {
      const request = httpRequest(
        `${forwarder.pageOrigin}/events`,
        { headers: { cookie }, agent: false },
        (response) => {
          response.once("data", (first: Buffer) => {
            expect(first.toString()).toBe("first");
            response.once("data", (second: Buffer) => {
              expect(second.toString()).toBe("second");
              resolve(response.headers);
              request.destroy();
            });
            more("second");
          });
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(headers["set-cookie"]).toEqual(["a=1", "b=2, c"]);
    expect(headers.location).toBe(`${forwarder.pageOrigin}/next`);
    expect(headers["x-octant-server-proxy"]).toBeUndefined();
  });

  it("gives up the host's side of a request the page left", async () => {
    let given: AbortSignal | undefined;
    const { forwarder } = await harness({
      answer: (request) => {
        given = request.signal;
        return new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
    });
    const cookie = await enter(forwarder);
    const request = httpRequest(`${forwarder.pageOrigin}/slow`, {
      headers: { cookie },
      agent: false,
    });
    request.on("error", () => undefined);
    request.end();
    await vi.waitFor(() => expect(given).toBeDefined());
    request.destroy();
    await vi.waitFor(() => expect(given?.aborted).toBe(true));
  });

  it("says once that the page ended when the host closed it, and says what else went wrong in its place", async () => {
    let status = 410;
    let body: unknown = { kind: "remote-server-proxy-refused", reason: "grant-closed" };
    const { forwarder, onEnded } = await harness({ answer: () => Response.json(body, { status }) });
    const cookie = await enter(forwarder);
    const page = () => ask(`${forwarder.pageOrigin}/`, { headers: { cookie } });

    body = { kind: "remote-server-proxy-refused", reason: "upstream-unreachable" };
    status = 502;
    await expect(page()).resolves.toMatchObject({
      status: 502,
      body: expect.stringContaining(COPY.serverSilent),
    });
    body = {};
    status = 429;
    await expect(page()).resolves.toMatchObject({ status: 503 });
    expect(onEnded).not.toHaveBeenCalled();

    body = { kind: "remote-server-proxy-refused", reason: "grant-closed" };
    status = 410;
    await expect(page()).resolves.toMatchObject({ status: 410 });
    status = 401;
    await expect(page()).resolves.toMatchObject({ status: 410 });
    expect(onEnded.mock.calls).toEqual([["server-stopped"]]);
  });

  it("signs a request again when the host turned its proof away, and ends the page the second time", async () => {
    const answers = [401, 200, 401, 401];
    const { forwarder, onEnded, signed } = await harness({
      answer: () => {
        const status = answers.shift() ?? 500;
        return status === 200
          ? new Response("the page", { headers: RELAYED })
          : Response.json({}, { status });
      },
    });
    const cookie = await enter(forwarder);
    const page = () => ask(`${forwarder.pageOrigin}/`, { headers: { cookie } });
    await expect(page()).resolves.toMatchObject({ status: 200, body: "the page" });
    expect(signed).toHaveLength(2);
    expect(onEnded).not.toHaveBeenCalled();
    await expect(page()).resolves.toMatchObject({ status: 410 });
    expect(onEnded.mock.calls).toEqual([["access-ended"]]);
  });

  it("never passes on an answer the host did not mark as the dev server's", async () => {
    const { forwarder } = await harness({ answer: () => new Response("the host's own page") });
    const cookie = await enter(forwarder);
    const answer = await ask(`${forwarder.pageOrigin}/`, { headers: { cookie } });
    expect(answer.status).toBe(502);
    expect(answer.body).not.toContain("the host's own page");
  });

  it("says so when the host cannot be reached, and when this phone may no longer sign", async () => {
    const away = await harness({ sendToHost: () => Promise.reject(new TypeError("offline")) });
    await expect(
      ask(`${away.forwarder.pageOrigin}/`, {
        headers: { cookie: await enter(away.forwarder) },
      }),
    ).resolves.toMatchObject({ status: 502, body: expect.stringContaining(COPY.unreachable) });
    expect(away.onEnded).not.toHaveBeenCalled();

    const ended = await harness({
      sign: async () => ({ status: "refused", reason: "grant-not-held" }),
    });
    await expect(
      ask(`${ended.forwarder.pageOrigin}/`, {
        headers: { cookie: await enter(ended.forwarder) },
      }),
    ).resolves.toMatchObject({ status: 410 });
    expect(ended.onEnded.mock.calls).toEqual([["access-ended"]]);
  });

  it("denies the page the phone's camera, microphone and place, whatever the dev server allows", async () => {
    const { forwarder } = await harness({
      answer: () =>
        new Response("ok", { headers: { ...RELAYED, "permissions-policy": "microphone=*" } }),
    });
    const answer = await ask(`${forwarder.pageOrigin}/`, {
      headers: { cookie: await enter(forwarder) },
    });
    const policy = String(answer.headers["permissions-policy"]);
    expect(policy).not.toContain("*");
    for (const feature of ["camera=()", "microphone=()", "geolocation=()"]) {
      expect(policy.split(", ")).toContain(feature);
    }
  });

  it("registers no worker that would outlive the page", async () => {
    const { forwarder, sent } = await harness();
    await expect(
      ask(`${forwarder.pageOrigin}/sw.js`, {
        headers: { cookie: await enter(forwarder), "service-worker": "script" },
      }),
    ).resolves.toMatchObject({ status: 403 });
    expect(sent).toEqual([]);
  });

  it("shows what a web view shows, and says so in place of a file it would save", async () => {
    let headers: Record<string, string> = {};
    const { forwarder } = await harness({
      answer: () => new Response("bytes", { headers: { ...RELAYED, ...headers } }),
    });
    const cookie = await enter(forwarder);
    const open = (destination: string) =>
      ask(`${forwarder.pageOrigin}/file`, { headers: { cookie, "sec-fetch-dest": destination } });
    for (const type of ["text/html; charset=utf-8", "application/json", "image/svg+xml"]) {
      headers = { "content-type": type };
      await expect(open("document")).resolves.toMatchObject({ status: 200 });
    }
    for (const saved of [
      { "content-type": "application/zip" },
      { "content-type": "text/csv", "content-disposition": "attachment; filename=a.csv" },
    ]) {
      headers = saved;
      await expect(open("document")).resolves.toMatchObject({
        status: 415,
        body: expect.stringContaining(COPY.download),
      });
      // The page's own script reads the same file as before.
      await expect(open("empty")).resolves.toMatchObject({ status: 200, body: "bytes" });
    }
  });

  it("refuses an upload the host would not take before reading it", async () => {
    const { forwarder, sent } = await harness();
    const cookie = await enter(forwarder);
    const { port } = new URL(forwarder.pageOrigin);
    const answer = await raw(
      Number(port),
      `POST / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${cookie}\r\nContent-Length: ${8 * 1024 * 1024 + 1}\r\n\r\n`,
    );
    expect(answer).toMatch(/^HTTP\/1\.1 413 /);
    expect(sent).toEqual([]);
  });

  it("holds only so many uploads at once, and frees their room", async () => {
    const { forwarder } = await harness();
    const cookie = await enter(forwarder);
    const { port } = new URL(forwarder.pageOrigin);
    const upload = `POST / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${cookie}\r\nContent-Length: ${8 * 1024 * 1024}\r\n\r\n`;
    const held = [connect(Number(port), "127.0.0.1"), connect(Number(port), "127.0.0.1")];
    for (const socket of held) socket.write(upload);
    const small = () =>
      ask(`${forwarder.pageOrigin}/`, { method: "POST", headers: { cookie }, body: "x" });
    await vi.waitFor(async () => expect((await small()).status).toBe(503));
    for (const socket of held) socket.destroy();
    await vi.waitFor(async () => expect((await small()).status).toBe(200));
  });

  it("keeps room for the page when others hold connections open without a request", async () => {
    const { forwarder } = await harness();
    const { port } = new URL(forwarder.pageOrigin);
    const idle = Array.from({ length: MOBILE_SITE_MAX_UNPROVEN + 4 }, () =>
      connect(Number(port), "127.0.0.1"),
    );
    let dropped = 0;
    for (const socket of idle) {
      socket.on("error", () => undefined);
      socket.on("close", () => (dropped += 1));
      socket.resume();
    }
    await vi.waitFor(() => expect(dropped).toBe(4));
    for (const socket of idle) socket.destroy();
  });

  it("closes the port, its connections and its requests when it stops", async () => {
    let given: AbortSignal | undefined;
    const { forwarder, port, onEnded } = await harness({
      answer: (request) => {
        given = request.signal;
        return new Promise<Response>(() => undefined);
      },
    });
    const cookie = await enter(forwarder);
    const waiting = ask(`${forwarder.pageOrigin}/slow`, { headers: { cookie } });
    const lost = expect(waiting).rejects.toThrow();
    await vi.waitFor(() => expect(given).toBeDefined());

    forwarder.stop();
    await lost;
    expect(given?.aborted).toBe(true);
    await vi.waitFor(() => expect(port.openSockets()).toBe(0));
    await expect(ask(`${forwarder.pageOrigin}/`, { headers: { cookie } })).rejects.toThrow();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("says the page ended when the phone closes the port under it", async () => {
    const { port, onEnded } = await harness();
    port.closePort();
    await vi.waitFor(() => expect(onEnded.mock.calls).toEqual([["port-closed"]]));
  });

  it("opens nothing when the phone gives no port", async () => {
    await expect(
      openMobileSiteForwarder({
        grant: GRANT,
        listenerOrigin: LISTENER,
        listen: async () => undefined,
        sign: vi.fn(),
        sendToHost: vi.fn(),
        upgradeToHost: vi.fn(),
        copy: COPY,
        onEnded: vi.fn(),
      }),
    ).resolves.toBeUndefined();
  });
});

describe("a page's live reload over the phone's forwarder", () => {
  const upgradeHead = (port: string, cookie: string) =>
    [
      "GET /hmr?token=1 HTTP/1.1",
      `Host: 127.0.0.1:${port}`,
      `Cookie: ${cookie}`,
      `Origin: http://127.0.0.1:${port}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Protocol: vite-hmr",
      "",
      "",
    ].join("\r\n");
  const switchedBy = (socket: ListenerSocket, extra: Record<string, string> = {}) =>
    ({
      status: "switched",
      headers: Object.entries({
        Upgrade: "websocket",
        Connection: "Upgrade",
        "Sec-WebSocket-Accept": "accept-value",
        "Sec-WebSocket-Protocol": "vite-hmr",
        ...extra,
      }),
      socket,
    }) satisfies ListenerUpgradeAnswer;

  /** The host's end of the socket: echoes what it is sent until it is closed. */
  function echo() {
    const queued: Uint8Array[] = [];
    let waiting: ((bytes: Uint8Array | undefined) => void) | undefined;
    const close = vi.fn(() => waiting?.(undefined));
    const socket: ListenerSocket = {
      read: () =>
        queued.length > 0
          ? Promise.resolve(queued.shift())
          : new Promise((resolve) => (waiting = resolve)),
      write: async (bytes) => {
        if (waiting === undefined) queued.push(bytes);
        else waiting(bytes);
        waiting = undefined;
        return true;
      },
      close,
    };
    return { socket, close };
  }

  it("signs the upgrade, passes the host's answer on and carries bytes both ways", async () => {
    const far = echo();
    const upgradeToHost = vi.fn(async () => switchedBy(far.socket));
    const { forwarder, signed } = await harness({ upgradeToHost });
    const cookie = await enter(forwarder);
    const { port } = new URL(forwarder.pageOrigin);
    const page = connect(Number(port), "127.0.0.1");
    let received = "";
    page.on("data", (chunk: Buffer) => (received += chunk.toString("latin1")));
    page.write(`${upgradeHead(port, cookie)}early`);

    await vi.waitFor(() => expect(received).toContain("early"));
    expect(received).toBe(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: accept-value\r\nSec-WebSocket-Protocol: vite-hmr\r\n\r\nearly",
    );
    page.write("later");
    await vi.waitFor(() => expect(received.endsWith("earlylater")).toBe(true));
    expect(signed[0]).toMatchObject({ method: "GET", pathQuery: `${GRANT_PATH}/hmr?token=1` });
    expect(upgradeToHost).toHaveBeenCalledWith(
      `${GRANT_PATH}/hmr?token=1`,
      expect.arrayContaining([
        ["upgrade", "websocket"],
        ["connection", "Upgrade"],
        ["sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ=="],
        ["x-octant-device-proof", "proof"],
      ]),
      expect.any(AbortSignal),
    );

    page.destroy();
    await vi.waitFor(() => expect(far.close).toHaveBeenCalled());
  });

  it("refuses an upgrade without the page's cookie before asking the host", async () => {
    const upgradeToHost = vi.fn();
    const { forwarder } = await harness({ upgradeToHost });
    const { port } = new URL(forwarder.pageOrigin);
    await expect(raw(Number(port), upgradeHead(port, "sid=1"))).resolves.toMatch(
      /^HTTP\/1\.1 403 /,
    );
    expect(upgradeToHost).not.toHaveBeenCalled();
  });

  it("switches to nothing but a WebSocket framed as the page asked", async () => {
    for (const extra of [
      { Upgrade: "h2c" },
      { "Sec-WebSocket-Extensions": "permessage-deflate" },
    ]) {
      const far = echo();
      const { forwarder } = await harness({
        upgradeToHost: async () => switchedBy(far.socket, extra),
      });
      const cookie = await enter(forwarder);
      const { port } = new URL(forwarder.pageOrigin);
      await expect(raw(Number(port), upgradeHead(port, cookie))).resolves.toMatch(
        /^HTTP\/1\.1 502 /,
      );
      expect(far.close).toHaveBeenCalled();
    }
  });
});

/** Writes `text` on a connection of its own and gives everything that came back. */
function raw(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let received = "";
    socket.on("data", (chunk: Buffer) => (received += chunk.toString("latin1")));
    socket.on("end", () => resolve(received));
    socket.on("error", reject);
    socket.write(text);
  });
}

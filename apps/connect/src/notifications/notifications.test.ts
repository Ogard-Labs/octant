// Phone notifications as a computer meets them: the real service on loopback,
// with stand-ins for Apple's two services and for Google.

import { afterEach, describe, expect, it } from "bun:test";
import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { createServer, type Http2Server, type ServerHttp2Stream } from "node:http2";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeStableHostId,
  REMOTE_PUSH_PLACEHOLDER_ALERT,
  SEALED_PUSH_TEXT_BYTES,
  type UtcTimestamp,
} from "@octant/contracts";
import { PHONE_NOTIFICATION_SERVICE_PATHS as PATHS } from "@octant/contracts/phone-notification-service";
import { LIVE_STATUS_CARD_REACH_MS } from "@octant/domain/phone-notification-service-policy";
import { readNotificationsConfig, type NotificationsConfig } from "./config.ts";
import { startNotificationsService } from "./server.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const pem = (key: KeyObject) => String(key.export({ type: "pkcs8", format: "pem" }));
const applePem = pem(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey);
const googleAccount = JSON.stringify({
  client_email: "push@demo-project.iam.gserviceaccount.com",
  private_key: pem(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey),
  project_id: "demo-project",
  token_uri: "https://evil.example.com/token",
});
const token = "ab".repeat(32);
const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const threadId = "00000000-0000-4000-8000-000000000001";
const start = Date.parse("2026-12-27T12:00:00.000Z");
const sealed = {
  encapsulatedKey: randomBytes(32).toString("base64url"),
  ciphertext: randomBytes(SEALED_PUSH_TEXT_BYTES + 16).toString("base64url"),
};
const newCard = () => randomBytes(32).toString("base64url");

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}
interface Answer {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

/** Apple, both where a push goes and where a channel is made and deleted. */
async function apple(
  reply: (seen: Seen) => Answer | "silence" | undefined = () => undefined,
  /** Holds an answer back until it settles. */
  held: (seen: Seen) => Promise<void> | undefined = () => undefined,
) {
  const seen: Seen[] = [];
  const channels = new Set<string>();
  let made = 0;
  const server: Http2Server = createServer();
  server.on("stream", (stream: ServerHttp2Stream, headers) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", async () => {
      const request: Seen = {
        method: String(headers[":method"]),
        path: String(headers[":path"]),
        headers: headers as Seen["headers"],
        body: Buffer.concat(chunks).toString("utf8"),
      };
      seen.push(request);
      await held(request);
      const stated = reply(request);
      if (stated === "silence") return;
      let answer = stated;
      if (answer === undefined && request.path.endsWith("/channels")) {
        const id = String(request.headers["apns-channel-id"] ?? "");
        if (request.method === "DELETE") {
          channels.delete(id);
          answer = { status: 204 };
        } else {
          const channel = `Y2hhbm5lbA${String((made += 1))}==`;
          channels.add(channel);
          answer = { status: 201, headers: { "apns-channel-id": channel } };
        }
      }
      answer ??= { status: 200 };
      stream.respond({ ":status": answer.status, ...answer.headers });
      stream.end(answer.body ?? "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => void server.close());
  return {
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    seen,
    channels,
    pushes: () => seen.filter(({ path }) => path.startsWith("/3/device/")),
    broadcasts: () => seen.filter(({ path }) => path.startsWith("/4/broadcasts/")),
  };
}

function google() {
  const sent: Array<{ readonly message: Record<string, unknown> }> = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      if (new URL(request.url).pathname === "/token") {
        return Response.json({ access_token: "t", expires_in: 3600 });
      }
      sent.push((await request.json()) as (typeof sent)[number]);
      return Response.json({});
    },
  });
  cleanups.push(() => void server.stop(true));
  return { origin: `http://127.0.0.1:${String(server.port)}`, sent };
}

function environment(more: Record<string, string | undefined> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "octant-notifications-"));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
  return {
    OCTANT_CONNECT_NOTIFICATIONS_DATA_DIR: dataDir,
    OCTANT_CONNECT_NOTIFICATIONS_PORT: "0",
    OCTANT_CONNECT_APPLE_PUSH_KEY: applePem,
    OCTANT_CONNECT_APPLE_KEY_ID: "ABCDE12345",
    OCTANT_CONNECT_APPLE_TEAM_ID: "TEAM123456",
    OCTANT_CONNECT_APPLE_APP_ID: "app.octant.mobile",
    OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT: googleAccount,
    ...more,
  };
}

function configOf(env: Record<string, string | undefined>): NotificationsConfig {
  const read = readNotificationsConfig(env);
  if (read.status !== "ok") throw new Error(read.reason);
  return read.config;
}

function service(input: {
  readonly apple: Awaited<ReturnType<typeof apple>>;
  readonly google?: ReturnType<typeof google>;
  readonly env?: Record<string, string | undefined>;
}) {
  let now = start;
  const said: string[] = [];
  const config = configOf(environment(input.env));
  const run = () =>
    startNotificationsService(config, {
      clock: () => now,
      say: (line) => said.push(line),
      sendTimeoutMs: 300,
      origins: {
        apnsProduction: input.apple.origin,
        apnsChannelsProduction: input.apple.origin,
        ...(input.google === undefined
          ? {}
          : { googleTokenService: input.google.origin, fcm: input.google.origin }),
      },
    });
  let running = run();
  cleanups.push(() => running.stop());
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${running.listening}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return {
    post,
    said,
    dataDir: config.dataDir,
    get: (path: string) => fetch(`${running.listening}${path}`),
    sweep: () => running.sweep(),
    pass: (ms: number) => {
      now += ms;
    },
    restart: () => {
      running.stop();
      running = run();
    },
  };
}

const alert = (more: object = {}) => ({
  version: 1,
  platform: "ios",
  token,
  collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
  urgency: "high",
  sealed,
  ...more,
});

const liveStatus = (event: "start" | "update" | "end", more: object = {}) => ({
  version: 1,
  hostId,
  computerName: "Your computer",
  event,
  counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
  rows: [
    { threadId, mode: "code", status: "working", updatedAt: new Date(start).toISOString() },
  ] as ReadonlyArray<object>,
  sequence: 1,
  occurredAt: new Date(start).toISOString() as UtcTimestamp,
  staleAt: new Date(start + 600_000).toISOString() as UtcTimestamp,
  urgency: "normal",
  ...more,
});

const accepted = { status: 202, body: { status: "accepted" } };
const refusal = (status: number, code: string) => ({ status, body: { status: "refused", code } });

describe("an alert", () => {
  it("reaches an iPhone as the fixed placeholder with the sealed words beside it", async () => {
    const at = await apple();
    const { post } = service({ apple: at });
    expect(await post(PATHS.alerts, alert())).toEqual(accepted);
    const [push] = at.pushes();
    expect(push?.path).toBe(`/3/device/${token}`);
    expect(push?.headers["apns-topic"]).toBe("app.octant.mobile");
    expect(JSON.parse(push?.body ?? "")).toEqual({
      aps: { alert: REMOTE_PUSH_PLACEHOLDER_ALERT, "mutable-content": 1 },
      octant: { v: 3, key: sealed.encapsulatedKey, text: sealed.ciphertext },
    });
    // Apple takes at most 4 KiB.
    expect(Buffer.byteLength(push?.body ?? "")).toBeLessThan(4_096);
  });

  it("reaches an Android phone as data alone, and an app too old to open it as the placeholder", async () => {
    const at = await apple();
    const to = google();
    const { post } = service({ apple: at, google: to });
    expect(await post(PATHS.alerts, alert({ platform: "android", token: "fcm" }))).toEqual(
      accepted,
    );
    expect(to.sent[0]?.message).toMatchObject({
      token: "fcm",
      data: { v: "3", key: sealed.encapsulatedKey, text: sealed.ciphertext },
    });
    expect(await post(PATHS.alerts, alert({ sealed: undefined }))).toEqual(accepted);
    expect(JSON.parse(at.pushes()[0]?.body ?? "")).toEqual({
      aps: { alert: REMOTE_PUSH_PLACEHOLDER_ALERT, "mutable-content": 1 },
    });
  });

  it("carries no readable text, whatever a sender adds to it", async () => {
    const at = await apple();
    const { post } = service({ apple: at });
    for (const more of [
      { title: "Your bank" },
      { alert: { title: "Your bank" } },
      { sealed: { ...sealed, text: "Your bank" } },
      { sealed: { ...sealed, ciphertext: "WW91ciBiYW5r" } },
      { collapseId: "Your bank" },
      { version: 2 },
    ]) {
      expect(await post(PATHS.alerts, alert(more))).toEqual(refusal(400, "malformed"));
    }
    expect(await post(PATHS.alerts, "{")).toEqual(refusal(400, "malformed"));
    expect(at.seen).toHaveLength(0);
  });

  it("says that a phone is gone, or has another app, and tells only the operator of a bad key", async () => {
    const answers: Answer[] = [
      { status: 410, body: '{"reason":"Unregistered"}' },
      { status: 400, body: '{"reason":"DeviceTokenNotForTopic"}' },
      { status: 403, body: '{"reason":"InvalidProviderToken"}' },
      { status: 403, body: '{"reason":"InvalidProviderToken"}' },
      { status: 429, body: '{"reason":"TooManyRequests"}' },
    ];
    const at = await apple(() => answers.shift());
    const { post, said } = service({ apple: at });
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(410, "destination-gone"));
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(422, "wrong-app"));
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(502, "failed"));
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(502, "failed"));
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(503, "platform-throttled"));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Apple refused the push key");
    expect(said[0]).not.toContain(token);
  });

  it("is limited for each phone, however its token is spelt, and not for another", async () => {
    const at = await apple();
    const { post, pass } = service({ apple: at });
    for (let sent = 0; sent < 30; sent += 1) {
      const spelt = sent % 2 === 0 ? token : token.toUpperCase();
      expect(await post(PATHS.alerts, alert({ token: spelt }))).toEqual(accepted);
    }
    expect(await post(PATHS.alerts, alert())).toEqual(refusal(429, "too-many"));
    expect(await post(PATHS.alerts, alert({ token: "cd".repeat(32) }))).toEqual(accepted);
    pass(60_000);
    expect(await post(PATHS.alerts, alert())).toEqual(accepted);
  });
});

describe("a card", () => {
  it("starts on a channel made for it, is updated and ended by its id, and leaves no channel behind", async () => {
    const at = await apple();
    const { post, pass, sweep } = service({ apple: at });
    const card = newCard();
    const begin = { version: 1, card, token, liveStatus: liveStatus("start") };
    expect(await post(PATHS.cards, begin)).toEqual(accepted);
    const [channel] = at.channels;
    const push = JSON.parse(at.pushes()[0]?.body ?? "") as { aps: Record<string, unknown> };
    expect(push.aps["input-push-channel"]).toBe(channel);
    expect(push.aps["alert"]).toEqual({ title: "Your computer", body: "1 working" });
    // A second start of one card would put a second card on the phone.
    expect(await post(PATHS.cards, begin)).toEqual(refusal(409, "card-exists"));

    for (const event of ["update", "end"] as const) {
      const body = { version: 1, card, liveStatus: liveStatus(event) };
      expect(await post(PATHS.cardUpdates, body)).toEqual(accepted);
    }
    expect(at.broadcasts().map(({ headers }) => headers["apns-channel-id"])).toEqual([
      channel,
      channel,
    ]);

    // The channel holds the card's end for a phone out of reach, so it outlives the end.
    pass(LIVE_STATUS_CARD_REACH_MS - 1);
    await sweep();
    expect(at.channels.size).toBe(1);
    pass(1);
    await sweep();
    expect(at.channels.size).toBe(0);
    expect(
      await post(PATHS.cardUpdates, { version: 1, card, liveStatus: liveStatus("update") }),
    ).toEqual(refusal(410, "card-gone"));
  });

  it("is ended by an end that comes while it is still being started", async () => {
    let answer = () => {};
    const channelMade = new Promise<void>((resolve) => (answer = resolve));
    const at = await apple(undefined, ({ method, path }) =>
      method === "POST" && path.endsWith("/channels") ? channelMade : undefined,
    );
    const { post } = service({ apple: at });
    const card = newCard();
    const started = post(PATHS.cards, { version: 1, card, token, liveStatus: liveStatus("start") });
    while (at.seen.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const ended = post(PATHS.cardUpdates, { version: 1, card, liveStatus: liveStatus("end") });
    // Long enough for the end to arrive, and well within the wait for Apple.
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer();
    expect(await started).toEqual(accepted);
    expect(await ended).toEqual(accepted);
    expect(at.pushes()).toHaveLength(1);
    expect(at.broadcasts()).toHaveLength(1);
  });

  it("gives its channel back at once when Apple refuses the start", async () => {
    const at = await apple(({ path }) =>
      path.startsWith("/3/device/")
        ? { status: 400, body: '{"reason":"BadDeviceToken"}' }
        : undefined,
    );
    const { post } = service({ apple: at });
    const begin = { version: 1, card: newCard(), token, liveStatus: liveStatus("start") };
    expect(await post(PATHS.cards, begin)).toEqual(refusal(422, "wrong-app"));
    // The computer has its answer before the channel is gone.
    while (at.channels.size > 0) await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it("keeps its channel when Apple never answered the start, because the card may be up", async () => {
    const at = await apple(({ path }) => (path.startsWith("/3/device/") ? "silence" : undefined));
    const { post } = service({ apple: at });
    const card = newCard();
    const begin = { version: 1, card, token, liveStatus: liveStatus("start") };
    expect(await post(PATHS.cards, begin)).toEqual(refusal(504, "platform-unreachable"));
    expect(at.channels.size).toBe(1);
    expect(
      await post(PATHS.cardUpdates, { version: 1, card, liveStatus: liveStatus("end") }),
    ).toEqual(accepted);
  });

  it("is still there after a restart, and is deleted on time, with its id nowhere on the disk", async () => {
    const at = await apple();
    const { post, pass, restart, sweep, dataDir } = service({ apple: at });
    const card = newCard();
    await post(PATHS.cards, { version: 1, card, token, liveStatus: liveStatus("start") });
    restart();
    const update = { version: 1, card, liveStatus: liveStatus("update") };
    expect(await post(PATHS.cardUpdates, update)).toEqual(accepted);
    const written = ["", "-wal"]
      .map((end) => readFileSync(join(dataDir, `notifications.sqlite${end}`), "latin1"))
      .join("");
    for (const secret of [card, token, hostId, threadId]) expect(written).not.toContain(secret);
    restart();
    pass(LIVE_STATUS_CARD_REACH_MS);
    await sweep();
    expect(at.channels.size).toBe(0);
  });

  it("asks Apple again later when a channel could not be deleted", async () => {
    let refuse = true;
    const at = await apple(({ method }) =>
      method === "DELETE" && refuse ? { status: 500 } : undefined,
    );
    const { post, pass, sweep } = service({ apple: at });
    await post(PATHS.cards, {
      version: 1,
      card: newCard(),
      token,
      liveStatus: liveStatus("start"),
    });
    pass(LIVE_STATUS_CARD_REACH_MS);
    await sweep();
    refuse = false;
    await sweep();
    expect(at.channels.size).toBe(1);
    pass(10 * 60_000);
    await sweep();
    expect(at.channels.size).toBe(0);
  });

  it("belongs to whoever holds its id, and takes only what a card can be", async () => {
    const at = await apple();
    const { post } = service({ apple: at });
    const card = newCard();
    const update = liveStatus("update");
    expect(await post(PATHS.cardUpdates, { version: 1, card, liveStatus: update })).toEqual(
      refusal(410, "card-gone"),
    );
    for (const [path, body] of [
      [PATHS.cards, { version: 1, card, token, liveStatus: update }],
      [PATHS.cards, { version: 1, card: "guess", token, liveStatus: liveStatus("start") }],
      [PATHS.cardUpdates, { version: 1, card, liveStatus: liveStatus("start") }],
      [PATHS.liveStatus, { version: 1, platform: "ios", token, liveStatus: liveStatus("start") }],
      [
        PATHS.liveStatus,
        { version: 1, platform: "ios", token, liveStatus: { ...update, note: 1 } },
      ],
    ] as const) {
      expect(await post(path, body)).toEqual(refusal(400, "malformed"));
    }
    expect(at.seen).toHaveLength(0);
  });

  it("is limited for each phone, and an end is never the one too many", async () => {
    const at = await apple();
    const { post } = service({ apple: at });
    let last = newCard();
    for (let count = 0; count < 30; count += 1) {
      last = newCard();
      const begin = { version: 1, card: last, token, liveStatus: liveStatus("start") };
      expect(await post(PATHS.cards, begin)).toEqual(accepted);
    }
    const more = { version: 1, card: newCard(), token, liveStatus: liveStatus("start") };
    expect(await post(PATHS.cards, more)).toEqual(refusal(429, "too-many"));
    const update = { version: 1, card: last, liveStatus: liveStatus("update") };
    for (let count = 0; count < 30; count += 1) await post(PATHS.cardUpdates, update);
    expect(await post(PATHS.cardUpdates, update)).toEqual(refusal(429, "too-many"));
    expect(await post(PATHS.cardUpdates, { ...update, liveStatus: liveStatus("end") })).toEqual(
      accepted,
    );
  });

  it("on Android, or one an iPhone started itself, is followed by the phone's own token", async () => {
    const at = await apple();
    const to = google();
    const { post } = service({ apple: at, google: to });
    const update = { version: 1, liveStatus: liveStatus("update") };
    expect(await post(PATHS.liveStatus, { ...update, platform: "ios", token })).toEqual(accepted);
    expect(at.pushes()[0]?.headers["apns-push-type"]).toBe("liveactivity");
    expect(await post(PATHS.liveStatus, { ...update, platform: "android", token: "fcm" })).toEqual(
      accepted,
    );
    expect(to.sent[0]?.message).toMatchObject({ data: { type: "live-status" } });
  });
});

describe("the service", () => {
  it("says which phones it can send to, and refuses the others", async () => {
    const at = await apple();
    const { get, post } = service({
      apple: at,
      env: { OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT: undefined },
    });
    expect(await (await get(PATHS.about)).json()).toEqual({
      version: 1,
      platforms: { ios: true, android: false },
    });
    expect(await post(PATHS.alerts, alert({ platform: "android", token: "fcm" }))).toEqual(
      refusal(503, "not-offered"),
    );
    expect((await get("/v1/about")).status).toBe(404);
    expect((await get(PATHS.alerts)).status).toBe(404);
    expect((await get("/healthz")).status).toBe(200);
  });

  it("limits one network, named by the proxy only when there is one", async () => {
    const at = await apple();
    const behind = service({ apple: at, env: { OCTANT_CONNECT_TRUST_PROXY: "1" } });
    const from = (address: string) => ({ "x-forwarded-for": address });
    for (let count = 0; count < 600; count += 1) {
      await behind.post(PATHS.alerts, "{", from("203.0.113.7"));
    }
    expect(await behind.post(PATHS.alerts, "{", from("203.0.113.7"))).toEqual(
      refusal(429, "too-many"),
    );
    expect(await behind.post(PATHS.alerts, "{", from("203.0.113.8"))).toEqual(
      refusal(400, "malformed"),
    );
  });

  it("starts only with a key it can use, and never quotes one", () => {
    const refuses = (more: Record<string, string | undefined>) => {
      const read = readNotificationsConfig(environment(more));
      if (read.status !== "refused") throw new Error("expected a refusal");
      expect(read.reason).not.toContain("PRIVATE KEY");
      return read.reason;
    };
    expect(
      refuses({
        OCTANT_CONNECT_APPLE_PUSH_KEY: undefined,
        OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT: undefined,
      }),
    ).toContain("Set an Apple push key");
    expect(refuses({ OCTANT_CONNECT_APPLE_APP_ID: undefined })).toContain("APPLE_APP_ID");
    expect(refuses({ OCTANT_CONNECT_APPLE_KEY_ID: "abc" })).toContain("ten capital letters");
    expect(refuses({ OCTANT_CONNECT_APPLE_PUSH_KEY: "nonsense" })).toContain(".p8");
    expect(refuses({ OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT: "{}" })).toContain("service account");
    expect(refuses({ OCTANT_CONNECT_APPLE_ENVIRONMENT: "test" })).toContain("production");
    expect(refuses({ OCTANT_CONNECT_NOTIFICATIONS_DATA_DIR: undefined })).toContain("DATA_DIR");
  });
});

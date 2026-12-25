// Verifies direct APNs (HTTP/2) and FCM (HTTPS) sending from any host:
// alert payloads, APNs liveactivity push type and topic, FCM data-only alert
// and live-status payloads (without collapse_key), the Live Activity channel
// requests (make, start, broadcast, delete), and fixed outbound origins so no
// gateway or credential-supplied token_uri is ever contacted.

import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import {
  createServer as createHttp2Server,
  type Http2Server,
  type ServerHttp2Stream,
} from "node:http2";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { decodeStableHostId, type UtcTimestamp } from "@octant/contracts";
import {
  buildLiveStatusPushMessage,
  buildPushAlert,
} from "@octant/domain/push-notification-policy";
import { createDirectPushSender, DIRECT_PUSH_ORIGINS } from "./directPushSenders";
import { createDirectPushDeliveryTransport } from "./directPushDeliveryTransport";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const exportPem = (key: KeyObject) => String(key.export({ type: "pkcs8", format: "pem" }));
const applePem = exportPem(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey);
const googlePem = exportPem(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey);

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const threadId = "00000000-0000-4000-8000-000000000001";
const occurredAt = "2026-11-28T12:00:00.000Z" as UtcTimestamp;
const staleAt = "2026-11-28T12:30:00.000Z" as UtcTimestamp;

async function startFakeApns(status = 200, reason = "Unregistered") {
  const requests: Array<{
    readonly path: string;
    readonly headers: Record<string, string | string[] | undefined>;
    readonly body: Record<string, unknown>;
  }> = [];
  const server: Http2Server = createHttp2Server();
  server.on("stream", (stream: ServerHttp2Stream, headers) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      requests.push({
        path: String(headers[":path"] ?? ""),
        headers: headers as Record<string, string | string[] | undefined>,
        body,
      });
      stream.respond({ ":status": status });
      stream.end(status === 200 ? "" : JSON.stringify({ reason }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, requests };
}

async function startFakeHttpServer(
  respond: (request: IncomingMessage, body: string) => { status: number; body: unknown },
) {
  const requests: Array<{
    readonly url: string;
    readonly headers: IncomingMessage["headers"];
    readonly body: string;
  }> = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({ url: req.url ?? "", headers: req.headers, body });
      const answer = respond(req, body);
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, requests };
}

interface FakeAppleRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** An Apple stand-in that takes a request with no body, which a channel deletion is. */
async function startFakeApple(
  respond: (request: FakeAppleRequest) => {
    readonly status: number;
    readonly reason?: string;
    readonly headers?: Record<string, string>;
  },
) {
  const requests: Array<FakeAppleRequest> = [];
  const server: Http2Server = createHttp2Server();
  server.on("stream", (stream: ServerHttp2Stream, headers) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => {
      const request: FakeAppleRequest = {
        method: String(headers[":method"] ?? ""),
        path: String(headers[":path"] ?? ""),
        headers: headers as Record<string, string | string[] | undefined>,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(request);
      const answer = respond(request);
      // An answer with no reason has no body: the headers close the stream,
      // as Apple's 201 and 204 do.
      const body =
        answer.reason === undefined ? undefined : JSON.stringify({ reason: answer.reason });
      stream.respond(
        { ":status": answer.status, ...answer.headers },
        { endStream: body === undefined },
      );
      if (body !== undefined) stream.end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, requests };
}

const appleCredential = {
  keyId: "ABCDE12345",
  teamId: "TEAM123456",
  bundleId: "app.octant.mobile",
  privateKey: applePem,
};

function liveStatusMessage(event: "start" | "update" | "end") {
  return buildLiveStatusPushMessage({
    event,
    hostId,
    computerLabel: "Studio Mac",
    sequence: 7,
    occurredAt,
    staleAt,
    counts: { needsYou: 1, failed: 0, working: 2, done: 0 },
    rows: [
      {
        threadId,
        mode: "code",
        status: "needs-input",
        updatedAt: occurredAt,
        title: "Fix release",
      },
    ],
    threadTitles: false,
    heldSecrets: { status: "ready", values: [] },
  });
}

describe("direct APNs and FCM push sending", () => {
  it("fixes production outbound origins to Apple and Google with no gateway origin", () => {
    expect(DIRECT_PUSH_ORIGINS).toEqual({
      apnsProduction: "https://api.push.apple.com",
      apnsDevelopment: "https://api.sandbox.push.apple.com",
      apnsChannelsProduction: "https://api-manage-broadcast.push.apple.com:2196",
      apnsChannelsDevelopment: "https://api-manage-broadcast.sandbox.push.apple.com:2195",
      googleTokenService: "https://oauth2.googleapis.com",
      fcm: "https://fcm.googleapis.com",
    });
  });

  it("sends v2 alerts and liveactivity updates directly over HTTP/2 to APNs", async () => {
    const apns = await startFakeApns(200);
    const sender = createDirectPushSender({
      credentials: {
        apple: async () => ({
          keyId: "ABCDE12345",
          teamId: "TEAM123456",
          bundleId: "app.octant.mobile",
          privateKey: applePem,
        }),
        google: async () => undefined,
      },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: apns.origin },
    });

    const alert = buildPushAlert({
      source: "thread",
      kind: "approval-needed",
      hostId,
      threadId,
      mode: "code",
      computerLabel: "Studio Mac",
      threadTitles: false,
      collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
      sequence: 1,
      occurredAt,
      heldSecrets: { status: "ready", values: [] },
    });
    expect(await sender.send({ platform: "ios", token: "a".repeat(64), message: alert })).toBe(
      "accepted",
    );

    const live = buildLiveStatusPushMessage({
      event: "update",
      hostId,
      computerLabel: "Studio Mac",
      sequence: 4,
      occurredAt,
      staleAt,
      counts: { needsYou: 1, failed: 0, working: 1, done: 0 },
      rows: [
        {
          threadId,
          mode: "code",
          status: "approval-needed",
          updatedAt: occurredAt,
          title: "Fix release",
        },
      ],
      threadTitles: false,
      heldSecrets: { status: "ready", values: [] },
    });
    expect(await sender.send({ platform: "ios", token: "b".repeat(64), message: live })).toBe(
      "accepted",
    );

    expect(apns.requests).toHaveLength(2);
    expect(apns.requests[0]?.headers["apns-push-type"]).toBe("alert");
    expect(apns.requests[0]?.headers["apns-topic"]).toBe("app.octant.mobile");
    expect(apns.requests[0]?.headers["apns-collapse-id"]).toBe("q2HnS1wZcV0k3fA8uYt7Rg");
    expect(apns.requests[0]?.body).toMatchObject({
      aps: {
        alert: { title: "Approval needed", body: "On Studio Mac" },
        "thread-id": hostId,
        "mutable-content": 1,
      },
      octant: { v: 2, kind: "approval-needed", hostId, threadId, mode: "code" },
    });

    expect(apns.requests[1]?.headers["apns-push-type"]).toBe("liveactivity");
    expect(apns.requests[1]?.headers["apns-topic"]).toBe(
      "app.octant.mobile.push-type.liveactivity",
    );
    // Only a start expires with its state; an update to a card that is there keeps Apple's own time.
    expect(apns.requests[1]?.headers["apns-expiration"]).toBeUndefined();
    expect(apns.requests[1]?.body).toMatchObject({
      aps: {
        event: "update",
        "stale-date": Math.floor(Date.parse(staleAt) / 1_000),
        "content-state": {
          name: "AgentActivity",
          props: {
            v: 1,
            hostId,
            computerName: "Studio Mac",
            sequence: 4,
            counts: { needsYou: 1, failed: 0, working: 1, done: 0 },
          },
        },
      },
    });
  });

  it("sends data-only v2 alerts with collapse_key and live-status without collapse_key directly to FCM", async () => {
    const oauth = await startFakeHttpServer(() => ({
      status: 200,
      body: { access_token: "google-access-token", expires_in: 3600 },
    }));
    const fcm = await startFakeHttpServer(() => ({
      status: 200,
      body: { name: "projects/demo-project/messages/1" },
    }));
    const sender = createDirectPushSender({
      credentials: {
        apple: async () => undefined,
        google: async () => ({
          projectId: "demo-project",
          clientEmail: "push@demo-project.iam.gserviceaccount.com",
          privateKey: googlePem,
        }),
      },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { googleTokenService: oauth.origin, fcm: fcm.origin },
    });

    const alert = buildPushAlert({
      source: "thread",
      kind: "waiting",
      hostId,
      threadId,
      mode: "work",
      computerLabel: "Studio Mac",
      threadTitles: false,
      collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
      sequence: 1,
      occurredAt,
      heldSecrets: { status: "ready", values: [] },
    });
    expect(await sender.send({ platform: "android", token: "fcm-tok-1", message: alert })).toBe(
      "accepted",
    );

    const live = buildLiveStatusPushMessage({
      event: "update",
      hostId,
      computerLabel: "Studio Mac",
      sequence: 2,
      occurredAt,
      staleAt,
      counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
      rows: [],
      threadTitles: false,
      heldSecrets: { status: "ready", values: [] },
    });
    expect(await sender.send({ platform: "android", token: "fcm-tok-1", message: live })).toBe(
      "accepted",
    );

    expect(oauth.requests).toHaveLength(1);
    expect(fcm.requests).toHaveLength(2);

    const alertBody = JSON.parse(fcm.requests[0]?.body ?? "{}") as {
      message: {
        android: { collapse_key?: string; priority: string };
        data: Record<string, string>;
      };
    };
    expect(alertBody.message.android.collapse_key).toBe("q2HnS1wZcV0k3fA8uYt7Rg");
    expect(alertBody.message.android.priority).toBe("HIGH");
    expect(alertBody.message.data).toEqual({
      v: "2",
      kind: "waiting",
      hostId,
      threadId,
      mode: "work",
      title: "Waiting for you",
      body: "On Studio Mac",
      category: "reply",
    });

    const liveBody = JSON.parse(fcm.requests[1]?.body ?? "{}") as {
      message: { android: { collapse_key?: string }; data: Record<string, string> };
    };
    expect(liveBody.message.android.collapse_key).toBeUndefined();
    expect(liveBody.message.data.v).toBe("2");
    expect(liveBody.message.data.type).toBe("live-status");
  });
});

describe("why a direct push failed", () => {
  const alert = buildPushAlert({
    source: "thread",
    kind: "completion",
    hostId,
    threadId,
    mode: "code",
    computerLabel: "Studio Mac",
    threadTitles: false,
    collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
    sequence: 1,
    occurredAt,
    heldSecrets: { status: "ready", values: [] },
  });
  const apple = {
    keyId: "ABCDE12345",
    teamId: "TEAM123456",
    bundleId: "app.octant.mobile",
    privateKey: applePem,
  };
  const google = {
    clientEmail: "svc@demo-project.iam.gserviceaccount.com",
    privateKey: googlePem,
    projectId: "demo-project",
  };

  async function appleAnswering(status: number, reason: string, key = applePem) {
    const apns = await startFakeApns(status, reason);
    return createDirectPushSender({
      credentials: {
        apple: async () => ({ ...apple, privateKey: key }),
        google: async () => undefined,
      },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: apns.origin },
    });
  }

  it("records a development-build token sent to Apple's production service as a wrong-environment failure that keeps the registration", async () => {
    const sender = await appleAnswering(400, "BadDeviceToken");
    expect(
      await sender.sendDetailed({ platform: "ios", token: "a".repeat(64), message: alert }),
    ).toEqual({
      outcome: "failed",
      reason: "apns-wrong-environment",
    });
  });

  it("tells a wrong Bundle ID and a refused key apart from other Apple refusals", async () => {
    const send = async (status: number, reason: string) =>
      (await appleAnswering(status, reason)).sendDetailed({
        platform: "ios",
        token: "a".repeat(64),
        message: alert,
      });
    expect((await send(400, "DeviceTokenNotForTopic")).reason).toBe("apns-wrong-topic");
    expect((await send(403, "TopicDisallowed")).reason).toBe("apns-wrong-topic");
    expect((await send(403, "InvalidProviderToken")).reason).toBe("apns-key-refused");
    expect((await send(403, "ExpiredProviderToken")).reason).toBe("apns-key-refused");
    expect((await send(429, "TooManyRequests")).reason).toBe("platform-throttled");
    expect((await send(500, "InternalServerError")).reason).toBe("platform-failed");
    expect(await send(410, "Unregistered")).toEqual({ outcome: "destination-gone" });
  });

  it("records an unreadable Apple key as a key failure before anything is sent", async () => {
    const apns = await startFakeApns(200);
    const sender = createDirectPushSender({
      credentials: {
        apple: async () => ({ ...apple, privateKey: "not a key" }),
        google: async () => undefined,
      },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: apns.origin },
    });
    expect(
      await sender.sendDetailed({ platform: "ios", token: "a".repeat(64), message: alert }),
    ).toEqual({
      outcome: "failed",
      reason: "apns-key-unreadable",
    });
    expect(apns.requests).toHaveLength(0);
  });

  it("records a refused Google token exchange and FCM's own refusals by reason", async () => {
    const oauthStatus = { value: 400 };
    const fcmAnswer: { status: number; body: unknown } = { status: 200, body: {} };
    const oauth = await startFakeHttpServer(() => ({
      status: oauthStatus.value,
      body: { access_token: "t", expires_in: 3600 },
    }));
    const fcm = await startFakeHttpServer(() => fcmAnswer);
    const sender = createDirectPushSender({
      credentials: { apple: async () => undefined, google: async () => google },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { googleTokenService: oauth.origin, fcm: fcm.origin },
    });
    const send = () => sender.sendDetailed({ platform: "android", token: "tok", message: alert });
    expect(await send()).toEqual({ outcome: "failed", reason: "fcm-token-refused" });

    // FCM answers with the generic Google status word in `error.status` and its
    // own code in an `FcmError` detail, as its error-codes page documents.
    const fcmError = (code: number, status: string, errorCode: string) => ({
      error: {
        code,
        message: "refused",
        status,
        details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }],
      },
    });
    oauthStatus.value = 200;
    fcmAnswer.status = 403;
    fcmAnswer.body = fcmError(403, "PERMISSION_DENIED", "SENDER_ID_MISMATCH");
    expect((await send()).reason).toBe("fcm-sender-mismatch");
    fcmAnswer.status = 401;
    fcmAnswer.body = fcmError(401, "UNAUTHENTICATED", "THIRD_PARTY_AUTH_ERROR");
    expect((await send()).reason).toBe("fcm-auth-refused");
    fcmAnswer.status = 429;
    fcmAnswer.body = fcmError(429, "RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED");
    expect((await send()).reason).toBe("platform-throttled");
    fcmAnswer.status = 500;
    fcmAnswer.body = fcmError(500, "INTERNAL", "INTERNAL");
    expect((await send()).reason).toBe("platform-failed");
  });

  it("says a platform that never answered was unreachable", async () => {
    const sender = createDirectPushSender({
      credentials: { apple: async () => apple, google: async () => undefined },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: "http://127.0.0.1:1" },
      timeoutMs: 500,
    });
    expect(
      (await sender.sendDetailed({ platform: "ios", token: "a".repeat(64), message: alert }))
        .reason,
    ).toBe("platform-unreachable");
  });
});

describe("which actions an alert offers", () => {
  const apple = {
    keyId: "ABCDE12345",
    teamId: "TEAM123456",
    bundleId: "app.octant.mobile",
    privateKey: applePem,
  };
  const google = {
    clientEmail: "svc@demo-project.iam.gserviceaccount.com",
    privateKey: googlePem,
    projectId: "demo-project",
  };
  const alertOf = (kind: "approval-needed" | "waiting" | "completion" | "failure") =>
    buildPushAlert({
      source: "thread",
      kind,
      hostId,
      threadId,
      mode: "code",
      computerLabel: "Studio Mac",
      threadTitles: false,
      collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
      sequence: 1,
      occurredAt,
      heldSecrets: { status: "ready", values: [] },
    });

  it.each([
    ["apple", "request answered"],
    ["oauth", "request answered"],
    ["apple", "sender off"],
    ["google", "sender off"],
    ["oauth", "sender off"],
  ] as const)("stops before dispatch during %s lookup with %s", async (lookup, change) => {
    let pending = true;
    let enabled = true;
    const stop = () => {
      if (change === "sender off") enabled = false;
      else pending = false;
    };
    const apns = await startFakeApns();
    const oauth = await startFakeHttpServer(() => {
      stop();
      return { status: 200, body: { access_token: "t", expires_in: 3600 } };
    });
    const fcm = await startFakeHttpServer(() => ({ status: 200, body: {} }));
    const sender = createDirectPushSender({
      credentials: {
        apple: async () => {
          stop();
          return apple;
        },
        google: async () => {
          if (lookup === "google") stop();
          return google;
        },
      },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: apns.origin, googleTokenService: oauth.origin, fcm: fcm.origin },
    });
    const transport = createDirectPushDeliveryTransport({
      sender,
      pushSender: {
        enabled: () => enabled,
        hasAnyCredentialSync: () => true,
        hasCredentialSync: () => true,
      },
    });
    const platform = lookup === "apple" ? "ios" : "android";
    const result = await transport.send({
      destination: { deviceId: "phone", platform, token: "a".repeat(64) },
      ...(lookup === "google"
        ? { message: alertOf("completion") }
        : { message: alertOf("waiting"), pendingRequest: true, current: () => pending }),
    });
    expect(enabled && pending).toBe(false);
    expect(result).toEqual({ kind: "failed", retryable: false, category: "provider-unavailable" });
    expect(oauth.requests).toHaveLength(lookup === "oauth" ? 1 : 0);
    expect(apns.requests).toHaveLength(0);
    expect(fcm.requests).toHaveLength(0);
  });

  it("marks approval and waiting alerts with their category on Apple and Google and changes nothing else in the payload", async () => {
    const apns = await startFakeApns(200);
    const oauth = await startFakeHttpServer(() => ({
      status: 200,
      body: { access_token: "t", expires_in: 3600 },
    }));
    const fcm = await startFakeHttpServer(() => ({ status: 200, body: {} }));
    const sender = createDirectPushSender({
      credentials: { apple: async () => apple, google: async () => google },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: {
        apnsProduction: apns.origin,
        googleTokenService: oauth.origin,
        fcm: fcm.origin,
      },
    });
    for (const kind of ["approval-needed", "waiting", "completion", "failure"] as const) {
      await sender.send({ platform: "ios", token: "a".repeat(64), message: alertOf(kind) });
      await sender.send({ platform: "android", token: "fcm-tok", message: alertOf(kind) });
    }
    const categories = apns.requests.map(
      (request) => (request.body.aps as { category?: string }).category,
    );
    expect(categories).toEqual(["review", "reply", "reply", undefined]);
    expect(
      fcm.requests.map(
        (request) =>
          (JSON.parse(request.body) as { message: { data: Record<string, string> } }).message.data
            .category,
      ),
    ).toEqual(["review", "reply", "reply", undefined]);
    expect(apns.requests[0]?.body).toEqual({
      aps: {
        alert: { title: "Approval needed", body: "On Studio Mac" },
        "thread-id": hostId,
        "mutable-content": 1,
        category: "review",
      },
      octant: { v: 2, kind: "approval-needed", hostId, threadId, mode: "code" },
    });
  });
});

describe("a Live Activity the computer starts by push", () => {
  const channelId = "dHJhbnNwb3J0LWNoYW5uZWw=";
  const channel = {
    id: channelId,
    environment: "production",
    bundleId: "app.octant.mobile",
  } as const;
  const startToken = "C".repeat(64);
  const seconds = Math.floor(Date.parse(occurredAt) / 1_000);

  async function harness(
    respond: Parameters<typeof startFakeApple>[0] = (request) =>
      request.method === "DELETE"
        ? { status: 204 }
        : request.path.endsWith("/channels")
          ? { status: 201, headers: { "apns-channel-id": channelId } }
          : { status: 200 },
    environment: "production" | "development" = "production",
  ) {
    const apple = await startFakeApple(respond);
    const sandbox = await startFakeApple(respond);
    const sender = createDirectPushSender({
      credentials: { apple: async () => appleCredential, google: async () => undefined },
      environment: () => environment,
      now: () => Date.parse(occurredAt),
      origins: {
        apnsProduction: apple.origin,
        apnsChannelsProduction: apple.origin,
        apnsDevelopment: sandbox.origin,
        apnsChannelsDevelopment: sandbox.origin,
      },
    });
    return { apple, sandbox, channels: sender.liveActivityChannels };
  }

  it("makes a channel, starts the phone's activity on it, follows it by broadcast and deletes it", async () => {
    const { apple, sandbox, channels } = await harness();

    expect(await channels.create()).toEqual({ outcome: "created", channel });
    expect(
      await channels.start({ token: startToken, channel, message: liveStatusMessage("start") }),
    ).toEqual({ outcome: "accepted" });
    expect(await channels.broadcast({ channel, message: liveStatusMessage("update") })).toEqual({
      outcome: "accepted",
    });
    expect(await channels.broadcast({ channel, message: liveStatusMessage("end") })).toEqual({
      outcome: "accepted",
    });
    expect(await channels.remove(channel)).toBe("removed");
    expect(sandbox.requests).toEqual([]);

    const [made, started, updated, ended, removed] = apple.requests;
    expect(apple.requests).toHaveLength(5);
    expect([made?.method, made?.path]).toEqual(["POST", "/1/apps/app.octant.mobile/channels"]);
    expect(JSON.parse(made?.body ?? "{}")).toEqual({
      "message-storage-policy": 1,
      "push-type": "LiveActivity",
    });
    expect(made?.headers["authorization"]).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);

    // The start is a push to the phone, naming the channel its card follows.
    expect([started?.method, started?.path]).toEqual([
      "POST",
      `/3/device/${startToken.toLowerCase()}`,
    ]);
    expect(started?.headers).toMatchObject({
      "apns-push-type": "liveactivity",
      "apns-topic": "app.octant.mobile.push-type.liveactivity",
      "apns-priority": "10",
      // Held for a phone out of reach only while the state it starts with is current.
      "apns-expiration": String(Math.floor(Date.parse(staleAt) / 1_000)),
    });
    expect(started?.headers["apns-channel-id"]).toBeUndefined();
    expect(JSON.parse(started?.body ?? "{}")).toEqual({
      aps: {
        timestamp: seconds,
        event: "start",
        "content-state": {
          name: "AgentActivity",
          props: {
            v: 1,
            hostId,
            computerName: "Studio Mac",
            counts: { needsYou: 1, failed: 0, working: 2, done: 0 },
            rows: [{ threadId, mode: "code", status: "needs-input", updatedAt: occurredAt }],
            sequence: 7,
            occurredAt,
            staleAt,
          },
        },
        "stale-date": Math.floor(Date.parse(staleAt) / 1_000),
        "attributes-type": "AgentActivityAttributes",
        attributes: { hostId },
        alert: { title: "Studio Mac", body: "1 waiting · 2 working" },
        "input-push-channel": channelId,
      },
    });

    // An update names the channel in a header and the app in the path: no
    // phone token, no topic, and nothing that starts an activity.
    expect([updated?.method, updated?.path]).toEqual([
      "POST",
      "/4/broadcasts/apps/app.octant.mobile",
    ]);
    expect(updated?.headers).toMatchObject({
      "apns-channel-id": channelId,
      "apns-push-type": "liveactivity",
      "apns-priority": "10",
      "apns-expiration": String(seconds + 8 * 3_600 - 300),
    });
    expect(updated?.headers["apns-topic"]).toBeUndefined();
    const updateAps = (JSON.parse(updated?.body ?? "{}") as { aps: Record<string, unknown> }).aps;
    expect(updateAps).toMatchObject({ event: "update", timestamp: seconds });
    expect(Object.keys(updateAps).sort()).toEqual([
      "content-state",
      "event",
      "stale-date",
      "timestamp",
    ]);

    const endAps = (JSON.parse(ended?.body ?? "{}") as { aps: Record<string, unknown> }).aps;
    expect(endAps).toMatchObject({ event: "end", "dismissal-date": seconds });
    expect(endAps["stale-date"]).toBeUndefined();

    expect([removed?.method, removed?.path, removed?.body]).toEqual([
      "DELETE",
      "/1/apps/app.octant.mobile/channels",
      "",
    ]);
    expect(removed?.headers["apns-channel-id"]).toBe(channelId);
  });

  it("uses a channel only where it was made, and ends its card and deletes it there", async () => {
    const { apple, sandbox, channels } = await harness(undefined, "development");
    expect(await channels.create()).toEqual({
      outcome: "created",
      channel: { ...channel, environment: "development" },
    });
    expect(sandbox.requests).toHaveLength(1);

    // A channel made for production, or under another app, is not one this
    // host can send to now, so nothing is sent and the host makes a new one.
    for (const other of [
      channel,
      { ...channel, environment: "development", bundleId: "app.other" },
    ] as const) {
      expect(
        await channels.start({
          token: startToken,
          channel: other,
          message: liveStatusMessage("start"),
        }),
      ).toEqual({ outcome: "channel-gone" });
      expect(
        await channels.broadcast({ channel: other, message: liveStatusMessage("update") }),
      ).toEqual({
        outcome: "channel-gone",
      });
    }
    expect(apple.requests).toEqual([]);
    expect(sandbox.requests).toHaveLength(1);

    // A card on one is still ended, and the channel deleted, where it stands:
    // taking a card back does not wait for the setting to change back.
    expect(await channels.broadcast({ channel, message: liveStatusMessage("end") })).toEqual({
      outcome: "accepted",
    });
    expect(await channels.remove(channel)).toBe("removed");
    expect(apple.requests.map((request) => [request.method, request.path])).toEqual([
      ["POST", "/4/broadcasts/apps/app.octant.mobile"],
      ["DELETE", "/1/apps/app.octant.mobile/channels"],
    ]);
    expect(apple.requests[0]?.headers["apns-channel-id"]).toBe(channelId);
    const otherApp = { ...channel, environment: "development", bundleId: "app.other" } as const;
    expect(
      await channels.broadcast({ channel: otherApp, message: liveStatusMessage("end") }),
    ).toEqual({ outcome: "accepted" });
    expect(sandbox.requests.slice(1).map((request) => [request.method, request.path])).toEqual([
      ["POST", "/4/broadcasts/apps/app.other"],
    ]);
  });

  it("sends nothing for a message, token or channel that could not be what it claims", async () => {
    const { apple, channels } = await harness();
    expect(
      await channels.start({ token: startToken, channel, message: liveStatusMessage("update") }),
    ).toEqual({ outcome: "failed", reason: "platform-failed" });
    expect(await channels.broadcast({ channel, message: liveStatusMessage("start") })).toEqual({
      outcome: "failed",
      reason: "platform-failed",
    });
    expect(
      await channels.start({ token: "../1/apps", channel, message: liveStatusMessage("start") }),
    ).toEqual({ outcome: "destination-gone" });
    const forged = { ...channel, id: "id\r\nx-injected: 1" };
    expect(
      await channels.broadcast({ channel: forged, message: liveStatusMessage("update") }),
    ).toEqual({
      outcome: "channel-gone",
    });
    for (const unaddressable of [forged, { ...channel, bundleId: "app/../../4/broadcasts" }]) {
      expect(
        await channels.broadcast({ channel: unaddressable, message: liveStatusMessage("end") }),
      ).toEqual({ outcome: "channel-gone" });
    }
    expect(await channels.remove(forged)).toBe("removed");
    expect(await channels.remove({ ...channel, bundleId: "app/../../3/device" })).toBe("removed");
    expect(apple.requests).toEqual([]);
  });

  it("reads Apple's refusals as a missing capability, a full app, a gone channel or a gone phone", async () => {
    const refusing = (status: number, reason?: string) =>
      harness(() => ({ status, ...(reason === undefined ? {} : { reason }) }));

    expect(await (await refusing(403, "FeatureNotEnabled")).channels.create()).toEqual({
      outcome: "failed",
      reason: "apns-broadcast-not-enabled",
    });
    expect(await (await refusing(400, "CannotCreateChannelConfig")).channels.create()).toEqual({
      outcome: "failed",
      reason: "apns-channel-limit",
    });
    expect(await (await refusing(403, "InvalidProviderToken")).channels.create()).toEqual({
      outcome: "failed",
      reason: "apns-key-refused",
    });
    expect(await (await refusing(429)).channels.create()).toEqual({
      outcome: "failed",
      reason: "platform-throttled",
    });
    // A success that names no channel is no channel this host can address.
    expect(await (await refusing(201)).channels.create()).toEqual({
      outcome: "failed",
      reason: "platform-failed",
    });

    const start = (status: number, reason?: string) =>
      refusing(status, reason).then(({ channels }) =>
        channels.start({ token: startToken, channel, message: liveStatusMessage("start") }),
      );
    expect(await start(410, "Unregistered")).toEqual({ outcome: "destination-gone" });
    expect(await start(400, "ChannelNotRegistered")).toEqual({ outcome: "channel-gone" });
    expect(await start(400, "BadDeviceToken")).toEqual({
      outcome: "failed",
      reason: "apns-wrong-environment",
    });
    expect(await start(403, "FeatureNotEnabled")).toEqual({
      outcome: "failed",
      reason: "apns-broadcast-not-enabled",
    });

    const broadcast = (status: number, reason?: string) =>
      refusing(status, reason).then(({ channels }) =>
        channels.broadcast({ channel, message: liveStatusMessage("update") }),
      );
    expect(await broadcast(400, "BadChannelId")).toEqual({ outcome: "channel-gone" });
    expect(await broadcast(410, "ChannelNotRegistered")).toEqual({ outcome: "channel-gone" });
    expect(await broadcast(429, "TooManyRequests")).toEqual({
      outcome: "failed",
      reason: "platform-throttled",
    });
    expect(await broadcast(500)).toEqual({ outcome: "failed", reason: "platform-failed" });

    const remove = (status: number, reason?: string) =>
      refusing(status, reason).then(({ channels }) => channels.remove(channel));
    // Already gone, or refused in a way a later try cannot change.
    expect(await remove(404, "ChannelNotRegistered")).toBe("removed");
    expect(await remove(400, "BadChannelId")).toBe("removed");
    // Worth another try later.
    expect(await remove(403, "ExpiredProviderToken")).toBe("failed");
    expect(await remove(429)).toBe("failed");
    expect(await remove(503)).toBe("failed");
  });

  it("answers unavailable with no Apple key and unreachable when Apple never answers", async () => {
    const without = createDirectPushSender({
      credentials: { apple: async () => undefined, google: async () => undefined },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
    }).liveActivityChannels;
    expect(await without.create()).toEqual({ outcome: "unavailable" });
    expect(await without.remove(channel)).toBe("unavailable");
    expect(
      await without.start({ token: startToken, channel, message: liveStatusMessage("start") }),
    ).toEqual({ outcome: "unavailable" });
    expect(await without.broadcast({ channel, message: liveStatusMessage("update") })).toEqual({
      outcome: "unavailable",
    });

    const closed = "http://127.0.0.1:1";
    const unreachable = createDirectPushSender({
      credentials: { apple: async () => appleCredential, google: async () => undefined },
      environment: () => "production",
      now: () => Date.parse(occurredAt),
      origins: { apnsProduction: closed, apnsChannelsProduction: closed },
      timeoutMs: 500,
    }).liveActivityChannels;
    expect(await unreachable.create()).toEqual({
      outcome: "failed",
      reason: "platform-unreachable",
    });
    expect(await unreachable.remove(channel)).toBe("failed");
    expect(await unreachable.broadcast({ channel, message: liveStatusMessage("update") })).toEqual({
      outcome: "failed",
      reason: "platform-unreachable",
    });
  });
});

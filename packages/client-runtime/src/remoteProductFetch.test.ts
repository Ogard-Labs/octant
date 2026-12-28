import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import { AggregateId, decodeHostAnswer } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { createHostUpdateClient } from "./hostUpdateClient";
import { createFolderlessThreadClient } from "./folderlessThreadClient";
import { createCheckoutThreadClient } from "./checkoutThreadClient";
import { RemoteConnectionError } from "./remoteConnection";
import { createSpeechClient } from "./speechClient";
import { createFolderThreadClient } from "./folderThreadClient";
import { createInMemoryDeviceKeyStore } from "./remotePairingClient";
import { createRemoteProductFetch } from "./remoteProductFetch";
import { createRemoteSessionBridge } from "./remoteSessionBridge";
import {
  createFakeRemoteServer,
  type FakeRemoteServerConfig,
  fingerprintFromPem,
  HOST_ID,
  ORIGIN,
  TICKET_ID,
  HOST_KEY_FINGERPRINT,
} from "./remoteConnectionFixtures";
import { PLATFORM_LISTENER_TRUST } from "./remoteListenerTrust";

const hostId = decodeStableHostId(HOST_ID);
const now = "2026-08-03T00:00:00.000Z";

async function waitUntil(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for condition.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function pemFromPublicKey(publicKey: CryptoKey): Promise<string> {
  const spki = await crypto.subtle.exportKey("spki", publicKey);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(spki)));
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += 64) {
    lines.push(base64.slice(i, i + 64));
  }
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

async function readyBridge(
  handleProductRequest: NonNullable<FakeRemoteServerConfig["handleProductRequest"]>,
) {
  const server = createFakeRemoteServer({ handleProductRequest });
  const store = createInMemoryDeviceKeyStore();
  const keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pem = await pemFromPublicKey(keyPair.publicKey);
  const deviceId = "22222222-2222-4222-8222-222222222222";
  server.registerDevice({ deviceId, publicKeyPem: pem, fingerprint: fingerprintFromPem(pem) });
  const deviceKeyId = await store.set(keyPair, { origin: ORIGIN, hostId, deviceId });
  const bridge = createRemoteSessionBridge({ fetch: server.fetch, deviceKeyStore: store });
  bridge.connect({
    ticketId: TICKET_ID,
    hostId,
    deviceId,
    credentialGeneration: 1,
    deviceKeyId,
    origin: ORIGIN,
    hostKeyFingerprint: HOST_KEY_FINGERPRINT,
    listenerTrust: PLATFORM_LISTENER_TRUST,
  });
  await waitUntil(() => bridge.getState().kind === "ready");
  return { bridge, server };
}

describe("remote product fetch", () => {
  it("withholds a reviewed provider update if the session changes while signing", async () => {
    const { bridge, server } = await readyBridge(() => Response.json({}));
    const connection = bridge.connection();
    if (!connection) throw new Error("Expected a paired connection");
    const reviewed = connection.session();
    const fetch = createRemoteProductFetch({
      bridge,
      sessionCurrent: () => connection.session() === reviewed,
    });
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    const signing = vi.spyOn(crypto.subtle, "sign").mockImplementationOnce(async (...args) => {
      await connection.refresh();
      return sign(...args);
    });
    try {
      const response = await fetch(new URL("/api/providers/commands", ORIGIN), {
        method: "POST",
        body: JSON.stringify({ kind: "update-provider-cli", instanceId: TICKET_ID }),
      });
      expect(connection.session()).not.toBe(reviewed);
      const paths = vi
        .mocked(server.fetch)
        .mock.calls.map(([input]) => new URL(String(input)).pathname);
      expect(paths).not.toContain("/api/providers/commands");
      expect(response.status).toBe(401);
    } finally {
      signing.mockRestore();
      bridge.disconnect();
    }
  });

  it("keeps observing an update after the terminal session expires without transferring its offer", async () => {
    const { bridge } = await readyBridge(() =>
      Response.json({ hostKind: "headless", state: "running", fromVersion: "0.1.0" }),
    );
    const connection = bridge.connection();
    const session = connection?.session();
    if (!connection || !session) throw new Error("Expected a paired connection");
    const requests = vi.spyOn(connection, "authenticatedFetch");
    const paired = createRemoteProductFetch({ bridge });
    // The terminal supplies its own fetch port over this bridge.
    const client = createHostUpdateClient({
      baseUrl: ORIGIN,
      fetch: (input, init) => paired(input, init),
      bridge,
      windowCapability: "",
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.parse(session.idleExpiresAt) + 1);
      const requestId = decodeHostAnswer(AggregateId)(TICKET_ID);
      await expect(client.update({ action: "status", requestId })).resolves.toMatchObject({
        state: "running",
      });
      expect(connection.session()).not.toBe(session);
      await expect(client.inspect({ forConfirmation: true })).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(requests).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      bridge.disconnect();
    }
  });

  it("expires an update offer on renewal and lets the same client inspect again", async () => {
    const snapshot = {
      capabilities: {
        managementApiVersion: 1,
        minManagementApiVersion: 1,
        wireVersion: "1",
        minWireVersion: "1",
        maxWireVersion: "1",
        hostKind: "headless",
        owner: "self-managed",
        origin: "installer-script",
        canCheck: true,
        canSelfUpdate: true,
        canChangePolicy: true,
        canRollback: true,
        canRestart: true,
        canSchedule: true,
        supportedChannels: ["stable"],
      },
      status: { hostKind: "headless", state: "idle", fromVersion: "0.1.0" },
      runningVersion: "0.1.0",
      availableVersion: "0.2.0",
      policy: {
        schemaVersion: 1,
        mode: "manual",
        ring: "stable",
        cadenceHours: 24,
        updatedAt: now,
      },
      history: [],
      quarantinedVersions: [],
      workInFlightCount: 0,
      pendingApprovalCount: 0,
    };
    const { bridge } = await readyBridge(() => Response.json(snapshot));
    const connection = bridge.connection();
    if (!connection) throw new Error("Expected a paired connection");
    const requests = vi.spyOn(connection, "authenticatedFetch");
    const client = createHostUpdateClient({
      baseUrl: ORIGIN,
      fetch: createRemoteProductFetch({ bridge }),
      windowCapability: "",
    });
    const start = () =>
      client.update({
        action: "start",
        requestId: decodeHostAnswer(AggregateId)(TICKET_ID),
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "stop-now" },
      });
    await client.inspect();
    vi.spyOn(connection, "renewIfSpent").mockImplementationOnce(() => connection.refresh());
    await expect(start()).rejects.toMatchObject({ statusCode: 401 });
    await expect(client.inspect({ forConfirmation: true })).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(requests).toHaveBeenCalledOnce();
    requests.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(client.inspect()).rejects.toMatchObject({ statusCode: 403 });
    await expect(start()).rejects.toMatchObject({ statusCode: 401 });
    await expect(client.inspect()).resolves.toMatchObject({ availableVersion: "0.2.0" });
    requests.mockResolvedValueOnce(Response.json({ ...snapshot.status, state: "running" }));
    await expect(start()).resolves.toMatchObject({ state: "running" });
  });

  it("reports each navigation client's own failure and forgets the cursor when renewal fails", async () => {
    const { bridge } = await readyBridge(() =>
      Response.json({ threads: [] }, { headers: { "x-octant-list-changes": "1" } }),
    );
    const connection = bridge.connection();
    if (!connection) throw new Error("Expected the paired connection.");
    const requests = vi.spyOn(connection, "authenticatedFetch");
    const port = {
      baseUrl: "http://127.0.0.1",
      fetch: createRemoteProductFetch({ bridge }),
      windowCapability: "",
    };
    const chat = createFolderlessThreadClient(port);
    await chat.navigation();
    requests.mockResolvedValueOnce(
      Response.json({ kind: "full", cursor: TICKET_ID, value: { threads: [] } }),
    );
    await chat.navigation();
    const failure = new RemoteConnectionError("unavailable", "Offline");
    vi.spyOn(connection, "renewIfSpent")
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(failure);
    await expect(chat.navigation()).rejects.toMatchObject({
      name: "FolderlessThreadClientFailure",
      category: "unavailable",
    });
    await expect(createCheckoutThreadClient(port).navigation()).rejects.toMatchObject({
      name: "CheckoutThreadClientFailure",
      category: "disconnected",
    });
    await expect(createFolderThreadClient(port).navigation()).rejects.toMatchObject({
      name: "FolderThreadClientFailure",
      status: 0,
    });
    await chat.navigation();
    expect(requests.mock.calls.map(([request]) => request.query)).toEqual([
      undefined,
      "?changes=start",
      undefined,
    ]);
  });

  it("renews after sleep before choosing a navigation cursor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { bridge } = await readyBridge(() =>
        Response.json({ threads: [] }, { headers: { "x-octant-list-changes": "1" } }),
      );
      const connection = bridge.connection();
      if (!connection) throw new Error("Expected the paired connection.");
      const requests = vi.spyOn(connection, "authenticatedFetch");
      const chat = createFolderlessThreadClient({
        baseUrl: ORIGIN,
        fetch: createRemoteProductFetch({ bridge }),
        windowCapability: "",
      });
      await chat.navigation();
      const first = connection.session()?.sessionId;
      vi.setSystemTime(Date.now() + 20 * 60_000);
      await expect(chat.navigation()).resolves.toEqual({ threads: [] });
      expect(connection.session()?.sessionId).not.toBe(first);
      expect(requests.mock.calls.map(([request]) => request.query)).toEqual([undefined, undefined]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards a pending list from a disconnected session and negotiates anew on reconnect", async () => {
    const pending = Promise.withResolvers<Response>();
    const value = { threads: [] };
    const { bridge } = await readyBridge(() => Response.json(value));
    const connection = bridge.connection();
    if (connection === undefined) throw new Error("Expected the paired connection.");
    const requests = vi
      .spyOn(connection, "authenticatedFetch")
      .mockResolvedValueOnce(Response.json(value, { headers: { "x-octant-list-changes": "1" } }))
      .mockResolvedValueOnce(Response.json({ kind: "full", cursor: TICKET_ID, value }))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json(value));
    const chat = createFolderlessThreadClient({
      baseUrl: ORIGIN,
      fetch: createRemoteProductFetch({ bridge }),
      windowCapability: "",
    });
    await chat.navigation();
    await chat.navigation();
    const delayed = chat.navigation();
    await waitUntil(() => requests.mock.calls.length === 3);
    connection.disconnect();
    await connection.reconnect();
    pending.resolve(Response.json(value));
    await expect(delayed).rejects.toMatchObject({ name: "FolderlessThreadClientFailure" });
    await chat.navigation();
    expect(requests.mock.calls.map(([request]) => request.query)).toEqual([
      undefined,
      "?changes=start",
      "?changes=" + TICKET_ID,
      undefined,
    ]);
  });

  it("lets an ordinary Chat client read and send over the paired session without a window identity", async () => {
    const seen: Array<{ method: string; path: string; headers: Headers; body: unknown }> = [];
    const { bridge, server } = await readyBridge((input) => {
      seen.push(input);
      if (input.method === "GET" && input.path === "/api/chat/bootstrap") {
        return Response.json({
          settings: {
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be concise.",
            version: 1,
            updatedAt: now,
          },
          threads: [],
        });
      }
      if (input.method === "POST" && input.path === "/api/chat/commands") {
        return Response.json({
          kind: "thread-created",
          thread: {
            id: "40000000-0000-4000-8000-000000000001",
            projectId: "30000000-0000-4000-8000-000000000001",
            title: "From the browser",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be concise.",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      return Response.json({ category: "unavailable" }, { status: 404 });
    });
    const chat = createFolderlessThreadClient({
      baseUrl: ORIGIN,
      fetch: createRemoteProductFetch({ bridge }),
      windowCapability: "never-sent",
    });

    const bootstrap = await chat.bootstrap();
    const created = await chat.execute({
      kind: THREAD_COMMAND.text.create,
      title: "From the browser",
      projectId: "30000000-0000-4000-8000-000000000001" as never,
    });

    expect(bootstrap.threads).toEqual([]);
    expect(created.kind).toBe("thread-created");
    expect(server.productProofVerified()).toBe(true);
    expect(seen.map((entry) => entry.path)).toEqual(["/api/chat/bootstrap", "/api/chat/commands"]);
    for (const entry of seen) {
      expect(entry.headers.get("x-octant-window-capability")).toBeNull();
      expect(entry.headers.get("x-octant-device-proof")).not.toBeNull();
    }
    expect(seen[1]?.headers.get("content-type")).toBe("application/json");
    expect(seen[1]?.headers.get("x-octant-command-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]?.body).toMatchObject({ kind: WIRE_THREAD_COMMAND.text.create });
  });

  it("sends to the paired host whatever base URL the client was built with, and only its API", async () => {
    const seen: string[] = [];
    const { bridge, server } = await readyBridge(({ path }) => {
      seen.push(path);
      return Response.json({ ok: true });
    });
    const fetch = createRemoteProductFetch({ bridge });

    const response = await fetch("http://127.0.0.1/api/chat/bootstrap");
    expect(response.ok).toBe(true);
    expect(server.productProofVerified()).toBe(true);
    expect(seen).toEqual(["/api/chat/bootstrap"]);
    await expect(fetch(`${ORIGIN}/index.html`)).rejects.toThrow(/paired host/i);
  });

  it("sends a paired browser's dictation clip as the signed multipart upload the host reads", async () => {
    const seen: Array<{ readonly contentType: string | null; readonly audio: Uint8Array }> = [];
    const { bridge, server } = await readyBridge(async ({ path, headers, body }) => {
      if (path !== "/api/speech/transcriptions" || !(body instanceof Uint8Array)) {
        return Response.json({ category: "invalid" }, { status: 400 });
      }
      const contentType = headers.get("content-type");
      const form = await new Response(Uint8Array.from(body), {
        headers: { "content-type": contentType ?? "" },
      }).formData();
      const audio = form.get("audio");
      if (!(audio instanceof Blob)) return Response.json({ category: "invalid" }, { status: 400 });
      seen.push({ contentType, audio: new Uint8Array(await audio.arrayBuffer()) });
      return Response.json({ text: "From the browser" });
    });
    const speech = createSpeechClient({
      baseUrl: ORIGIN,
      fetch: createRemoteProductFetch({ bridge }),
      windowCapability: "never-sent",
    });

    const transcript = await speech.transcribe({
      audio: new Blob([Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: "audio/webm" }),
    });

    expect(transcript).toEqual({ text: "From the browser" });
    expect(server.productProofVerified()).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect([...(seen[0]?.audio ?? [])]).toEqual([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
  });

  it("fails closed instead of queueing while the session is disconnected", async () => {
    const { bridge } = await readyBridge(() => Response.json({ ok: true }));
    const fetch = createRemoteProductFetch({ bridge });
    bridge.connection()?.disconnect();
    await waitUntil(() => bridge.getState().kind === "stale");

    await expect(
      fetch(`${ORIGIN}/api/chat/commands`, { method: "POST", body: "{}" }),
    ).rejects.toThrow(/disconnected/i);
  });
});

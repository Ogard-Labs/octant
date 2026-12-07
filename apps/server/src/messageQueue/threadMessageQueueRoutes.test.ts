import { describe, expect, it, vi } from "vitest";
import {
  decodeWindowId,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import { classifyProductAction } from "../authenticatedProductRoutes";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThreadMessageQueueRouteHandler } from "./threadMessageQueueRoutes";

const windowId = decodeWindowId("92000000-0000-4000-8000-000000000002");
const threadId = "92000000-0000-4000-8000-000000000001";
const capability = "A".repeat(43);
const enqueue = {
  kind: "enqueue",
  scope: { mode: "chat", threadId },
  expectedVersion: 0,
  requestId: "92000000-0000-4000-8000-000000000003",
  messageId: "92000000-0000-4000-8000-000000000004",
  payload: { mode: "chat", prompt: "Please continue." },
};

function setup() {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const read = vi.fn(async () => ({ status: "refused", reason: "unauthorized" }) as const);
  const execute = vi.fn(
    async (
      _windowId: typeof windowId,
      command: ThreadMessageQueueCommand,
      _context?: { readonly byPerson?: true },
    ): Promise<ThreadMessageQueueResult> => ({
      status: "refused",
      reason: "unauthorized",
      requestId: command.requestId,
    }),
  );
  const handle = createThreadMessageQueueRouteHandler({
    service: { read, execute },
    windowAuthorityStore: store,
    now: () => 1,
  });
  return { read, execute, handle };
}

describe("message queue routes", () => {
  it("authenticates before reading queued private content", async () => {
    const { handle, read } = setup();
    const denied = await handle(
      new Request(`http://localhost/api/thread-message-queue?mode=chat&threadId=${threadId}`),
    );
    expect(denied?.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    const allowed = await handle(
      new Request(`http://localhost/api/thread-message-queue?mode=chat&threadId=${threadId}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(allowed?.status).toBe(200);
    expect(read).toHaveBeenCalledWith(windowId, { mode: "chat", threadId });
    expect(await allowed?.json()).toEqual({ status: "refused", reason: "unauthorized" });
    expect(allowed?.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses injected authority and foreign origins without mutating the queue", async () => {
    const { handle, execute } = setup();
    const post = (body: unknown, origin = "http://localhost") =>
      new Request("http://localhost/api/thread-message-queue/commands", {
        method: "POST",
        headers: { "x-octant-window-capability": capability, origin },
        body: JSON.stringify(body),
      });
    expect((await handle(post({ ...enqueue, windowId })))?.status).toBe(400);
    expect((await handle(post(enqueue, "https://untrusted.example")))?.status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it("runs a paired device's read and command under the device's own scope", async () => {
    const { handle, read, execute } = setup();
    const deviceId = "92000000-0000-4000-8000-0000000000d1";
    const paired = (request: Request) => {
      bindPrincipalRouteContext(request, {
        principal: {
          kind: "remote-device",
          hostId: "11111111-1111-4111-8111-111111111111",
          deviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-0000000000aa",
        } as never,
        scopeId: decodeWindowId(deviceId),
      });
      return request;
    };
    await handle(
      paired(
        new Request(`http://127.0.0.1/api/thread-message-queue?mode=chat&threadId=${threadId}`),
      ),
    );
    expect(read).toHaveBeenCalledWith(deviceId, { mode: "chat", threadId });
    await handle(
      paired(
        new Request("http://127.0.0.1/api/thread-message-queue/commands", {
          method: "POST",
          headers: { origin: "http://127.0.0.1" },
          body: JSON.stringify(enqueue),
        }),
      ),
    );
    expect(execute).toHaveBeenCalledWith(deviceId, expect.objectContaining({ kind: "enqueue" }));
  });

  it("keeps a queued message's typed claim only from the person's own window or a device they paired", async () => {
    const { handle, execute } = setup();
    const deviceId = "92000000-0000-4000-8000-0000000000d2";
    const typed = { ...enqueue, payload: { ...enqueue.payload, typedByPerson: true } };
    const edit = {
      kind: "edit",
      scope: enqueue.scope,
      expectedVersion: 1,
      requestId: "92000000-0000-4000-8000-000000000005",
      messageId: enqueue.messageId,
      prompt: "Please continue, briefly.",
      typedByPerson: true,
    };
    const send = async (body: unknown, admittedBy?: "host-person" | "hub-roster") => {
      const request = new Request("http://127.0.0.1/api/thread-message-queue/commands", {
        method: "POST",
        headers: { origin: "http://127.0.0.1", "x-octant-window-capability": capability },
        body: JSON.stringify(body),
      });
      if (admittedBy !== undefined) {
        bindPrincipalRouteContext(request, {
          principal: {
            kind: "remote-device",
            hostId: "11111111-1111-4111-8111-111111111111",
            deviceId,
            credentialGeneration: 1,
            origin: "https://remote.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "55000000-0000-4000-8000-0000000000ab",
            admittedBy,
          } as never,
          scopeId: decodeWindowId(deviceId),
        });
      }
      await handle(request);
      return execute.mock.lastCall?.[1] as Record<string, unknown>;
    };

    expect(((await send(typed)).payload as Record<string, unknown>)["typedByPerson"]).toBe(true);
    expect(
      ((await send(typed, "host-person")).payload as Record<string, unknown>)["typedByPerson"],
    ).toBe(true);
    expect((await send(edit))["typedByPerson"]).toBe(true);
    // A device only the hub introduced is not the person: its claim is dropped.
    const enqueued = await send(typed, "hub-roster");
    expect((enqueued.payload as Record<string, unknown>)["typedByPerson"]).toBeUndefined();
    expect((await send(edit, "hub-roster"))["typedByPerson"]).toBeUndefined();
  });

  it("marks a message as queued by the person only from their own window or a device they paired", async () => {
    const { execute } = setup();
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const queuedByPerson = vi.fn();
    const handle = createThreadMessageQueueRouteHandler({
      service: { read: vi.fn(), execute },
      windowAuthorityStore: store,
      now: () => 1,
      noteQueuedByPerson: queuedByPerson,
    });
    const deviceId = "92000000-0000-4000-8000-0000000000d3";
    const send = async (
      body: unknown,
      from?: { readonly admittedBy: "host-person" | "hub-roster"; readonly origin?: string },
    ) => {
      const request = new Request("http://127.0.0.1/api/thread-message-queue/commands", {
        method: "POST",
        headers: { origin: "http://127.0.0.1", "x-octant-window-capability": capability },
        body: JSON.stringify(body),
      });
      if (from !== undefined) {
        bindPrincipalRouteContext(request, {
          principal: {
            kind: "remote-device",
            hostId: "11111111-1111-4111-8111-111111111111",
            deviceId,
            credentialGeneration: 1,
            origin: from.origin ?? "https://remote.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "55000000-0000-4000-8000-0000000000ac",
            admittedBy: from.admittedBy,
          } as never,
          scopeId: decodeWindowId(deviceId),
        });
      }
      await handle(request);
    };

    await send(enqueue);
    await send(enqueue, { admittedBy: "host-person" });
    expect(queuedByPerson.mock.calls).toEqual([
      [enqueue.messageId, threadId],
      [enqueue.messageId, threadId],
    ]);
    queuedByPerson.mockClear();
    await send(enqueue, { admittedBy: "hub-roster" });
    await send(enqueue, { admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN });
    await send({ ...enqueue, kind: "edit", prompt: "Edited." });
    expect(queuedByPerson).not.toHaveBeenCalled();
  });

  it("tells the queue an edit is the person's only from their own window or a device they paired", async () => {
    const { execute } = setup();
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handle = createThreadMessageQueueRouteHandler({
      service: { read: vi.fn(), execute },
      windowAuthorityStore: store,
      now: () => 1,
    });
    const deviceId = "92000000-0000-4000-8000-0000000000d4";
    const edit = {
      kind: "edit",
      scope: enqueue.scope,
      expectedVersion: 1,
      requestId: "92000000-0000-4000-8000-000000000006",
      messageId: enqueue.messageId,
      prompt: "Edited.",
    };
    const send = async (from?: {
      readonly admittedBy: "host-person" | "hub-roster";
      readonly origin?: string;
    }) => {
      const request = new Request("http://127.0.0.1/api/thread-message-queue/commands", {
        method: "POST",
        headers: { origin: "http://127.0.0.1", "x-octant-window-capability": capability },
        body: JSON.stringify(edit),
      });
      if (from !== undefined) {
        bindPrincipalRouteContext(request, {
          principal: {
            kind: "remote-device",
            hostId: "11111111-1111-4111-8111-111111111111",
            deviceId,
            credentialGeneration: 1,
            origin: from.origin ?? "https://remote.example",
            protocolVersion: 1,
            capabilityDigest: "a".repeat(64),
            sessionId: "55000000-0000-4000-8000-0000000000ad",
            admittedBy: from.admittedBy,
          } as never,
          scopeId: decodeWindowId(deviceId),
        });
      }
      await handle(request);
      return execute.mock.lastCall?.[2];
    };

    expect(await send()).toEqual({ byPerson: true });
    expect(await send({ admittedBy: "host-person" })).toEqual({ byPerson: true });
    expect(await send({ admittedBy: "hub-roster" })).toBeUndefined();
    expect(await send({ admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN })).toBeUndefined();
  });

  it("admits a paired device to the queue's read and its commands, and to nothing else there", () => {
    const action = (path: string, method: string) =>
      classifyProductAction(new Request(`https://octant.example${path}`, { method }));
    expect(action(`/api/thread-message-queue?mode=chat&threadId=${threadId}`, "GET")).toBe(
      "project.overview.read",
    );
    expect(action("/api/thread-message-queue/commands", "POST")).toBe("chat.send-turn");
    expect(action("/api/thread-message-queue", "POST")).toBeUndefined();
    expect(action("/api/thread-message-queue/commands", "GET")).toBeUndefined();
    expect(action("/api/thread-message-queue/other", "POST")).toBeUndefined();
  });

  it("bounds received bytes even when content length understates the request", async () => {
    const { handle, execute } = setup();
    const result = await handle(
      new Request("http://localhost/api/thread-message-queue/commands", {
        method: "POST",
        headers: { "x-octant-window-capability": capability, "content-length": "1" },
        body: " ".repeat(1024 * 1024 + 4097),
      }),
    );
    expect(result?.status).toBe(413);
    expect(execute).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  decodeAggregateVersion,
  decodeWindowId,
  decodeThreadMessageQueueScope,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import { classifyProductAction } from "../authenticatedProductRoutes";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import {
  createThreadMessageQueueRouteHandler,
  type ThreadMessageSentNow,
} from "./threadMessageQueueRoutes";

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

function setup(
  answer: (command: ThreadMessageQueueCommand) => ThreadMessageQueueResult = (command) => ({
    status: "refused",
    reason: "unauthorized",
    requestId: command.requestId,
  }),
  onMessageSent?: (sent: ThreadMessageSentNow) => void,
  onPersonWrote?: (scope: ThreadMessageQueueCommand["scope"]) => void,
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const read = vi.fn(
    async (): Promise<ThreadMessageQueueReadResult> => ({
      status: "refused",
      reason: "unauthorized",
    }),
  );
  const execute = vi.fn(
    async (
      _windowId: typeof windowId,
      command: ThreadMessageQueueCommand,
    ): Promise<ThreadMessageQueueResult> => answer(command),
  );
  const handle = createThreadMessageQueueRouteHandler({
    service: { read, execute },
    windowAuthorityStore: store,
    now: () => 1,
    ...(onMessageSent === undefined ? {} : { onMessageSent }),
    ...(onPersonWrote === undefined ? {} : { onPersonWrote }),
  });
  return { read, execute, handle };
}

const applied =
  (
    snapshot: {
      readonly paused?: boolean;
      readonly holdReason?: "host-restart";
      readonly status?: "applied" | "duplicate" | "conflict";
    } = {},
  ) =>
  (command: ThreadMessageQueueCommand): ThreadMessageQueueResult => ({
    status: snapshot.status ?? "applied",
    requestId: command.requestId,
    snapshot: {
      scope: command.scope,
      version: decodeAggregateVersion(1),
      paused: snapshot.paused ?? false,
      ...(snapshot.holdReason === undefined ? {} : { holdReason: snapshot.holdReason }),
      items: [],
    },
  });

const devicePrincipal = (
  deviceId: string,
  over: { readonly admittedBy?: "host-person" | "hub-roster"; readonly agent?: boolean } = {},
) =>
  ({
    kind: "remote-device",
    hostId: "11111111-1111-4111-8111-111111111111",
    deviceId,
    credentialGeneration: 1,
    origin: "https://remote.example",
    protocolVersion: 1,
    capabilityDigest: "a".repeat(64),
    sessionId: "55000000-0000-4000-8000-0000000000ac",
    ...(over.admittedBy === undefined ? {} : { admittedBy: over.admittedBy }),
    ...(over.agent === true ? { origin: "octant-agent-access" } : {}),
  }) as never;

describe("message queue routes", () => {
  it("shows the optional reply controls only to the person who can use them", async () => {
    const { handle, read } = setup();
    const question = { id: crypto.randomUUID(), questions: [{ prompt: "When?", options: [] }] };
    const snapshot = {
      scope: decodeThreadMessageQueueScope(enqueue.scope),
      version: decodeAggregateVersion(0),
      paused: false,
      items: [],
    };
    read.mockResolvedValue({ status: "ready", snapshot: { ...snapshot, question } });
    const url = `http://localhost/api/thread-message-queue?mode=chat&threadId=${threadId}`;
    const local = new Request(url, { headers: { "x-octant-window-capability": capability } });
    expect(await (await handle(local))?.json()).toMatchObject({ snapshot: { question } });
    const other = new Request(url);
    const deviceId = "92000000-0000-4000-8000-0000000000d1";
    bindPrincipalRouteContext(other, {
      principal: devicePrincipal(deviceId, { admittedBy: "hub-roster" }),
      scopeId: decodeWindowId(deviceId),
    });
    expect(await (await handle(other))?.json()).toEqual({ status: "ready", snapshot });
  });
  it("never lets an agent answer or dismiss a question as the person", async () => {
    const { handle, execute } = setup();
    const deviceId = "92000000-0000-4000-8000-0000000000d1";
    const questionId = crypto.randomUUID();
    for (const payload of [
      { ...enqueue, questionId },
      {
        kind: "dismiss-question",
        scope: enqueue.scope,
        questionId,
        requestId: enqueue.requestId,
        expectedVersion: 0,
      },
    ]) {
      const request = new Request("http://localhost/api/thread-message-queue/commands", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      bindPrincipalRouteContext(request, {
        principal: devicePrincipal(deviceId, { agent: true }),
        scopeId: decodeWindowId(deviceId),
      });
      expect((await handle(request))?.status).toBe(403);
    }
    expect(execute).not.toHaveBeenCalled();
  });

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
    // The person sent it from their own device, so no other sender is named.
    expect(execute).toHaveBeenCalledWith(
      deviceId,
      expect.objectContaining({ kind: "enqueue" }),
      undefined,
    );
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

  it("names a refused artifact command to this computer's windows, and in words every phone reads", async () => {
    const message =
      "/deck opens this thread's slide deck, “Launch review”, in a window on this computer.";
    const { handle } = setup((command) => ({
      status: "refused",
      requestId: command.requestId,
      reason: "artifact-command",
      message,
    }));
    const send = async (principal?: never) => {
      const request = new Request("http://127.0.0.1/api/thread-message-queue/commands", {
        method: "POST",
        headers: { origin: "http://127.0.0.1", "x-octant-window-capability": capability },
        body: JSON.stringify({ ...enqueue, payload: { mode: "chat", prompt: "/deck" } }),
      });
      if (principal !== undefined)
        bindPrincipalRouteContext(request, {
          principal,
          scopeId: decodeWindowId("92000000-0000-4000-8000-0000000000d3"),
        });
      return (await handle(request))?.json();
    };
    expect(await send()).toMatchObject({ reason: "artifact-command", message });
    // A phone's app may predate the reason, so it gets one every app decodes.
    for (const principal of [
      devicePrincipal("92000000-0000-4000-8000-0000000000d3", { admittedBy: "host-person" }),
      devicePrincipal("92000000-0000-4000-8000-0000000000d3", { admittedBy: "hub-roster" }),
      devicePrincipal("92000000-0000-4000-8000-0000000000d3", { agent: true }),
    ]) {
      expect(await send(principal)).toMatchObject({
        status: "refused",
        reason: "invalid-payload",
        message,
      });
    }
  });

  describe("a message sent now", () => {
    const code = { mode: "code", threadId } as const;
    const enqueueNow = {
      ...enqueue,
      scope: code,
      payload: { mode: "code", prompt: "Use the staging token instead." },
    };
    const post = (body: unknown, principal?: never) => {
      const request = new Request("http://127.0.0.1/api/thread-message-queue/commands", {
        method: "POST",
        headers: { origin: "http://127.0.0.1", "x-octant-window-capability": capability },
        body: JSON.stringify(body),
      });
      if (principal !== undefined)
        bindPrincipalRouteContext(request, {
          principal,
          scopeId: decodeWindowId("92000000-0000-4000-8000-0000000000e1"),
        });
      return request;
    };

    it("reports a steering message and a Send now once each, and no kept, refused, repeated, paused or held one", async () => {
      const sent: ThreadMessageSentNow[] = [];
      let answer = applied();
      const { handle } = setup(
        (command) => answer(command),
        (message) => sent.push(message),
      );
      await handle(post(enqueueNow));
      await handle(
        post({
          kind: "send-now",
          scope: code,
          expectedVersion: 1,
          requestId: "92000000-0000-4000-8000-000000000006",
          messageId: enqueue.messageId,
        }),
      );
      expect(sent).toEqual([
        { scope: code, windowId, hubIntroduced: false },
        { scope: code, windowId, hubIntroduced: false },
      ]);
      await handle(post({ ...enqueueNow, timing: "next-turn" }));
      await handle(
        post({
          kind: "pause",
          scope: code,
          expectedVersion: 1,
          requestId: "92000000-0000-4000-8000-000000000007",
        }),
      );
      for (const next of [
        (command: ThreadMessageQueueCommand): ThreadMessageQueueResult => ({
          status: "refused",
          reason: "queue-full",
          requestId: command.requestId,
        }),
        applied({ status: "duplicate" }),
        applied({ status: "conflict" }),
        applied({ paused: true }),
        applied({ holdReason: "host-restart" }),
      ]) {
        answer = next;
        await handle(post(enqueueNow));
      }
      expect(sent).toHaveLength(2);
    });

    it("reports a message from a window on this computer, a device paired at Full or at Approve and steer, and a hub-introduced device, and none from an agent", async () => {
      const sent: ThreadMessageSentNow[] = [];
      const { handle } = setup(applied(), (message) => sent.push(message));
      const device = "92000000-0000-4000-8000-0000000000e2";
      await handle(post(enqueueNow));
      await handle(post(enqueueNow, devicePrincipal(device, { admittedBy: "host-person" })));
      await handle(
        post(enqueueNow, {
          ...(devicePrincipal(device, { admittedBy: "host-person" }) as object),
          accessLevel: "approve-and-steer",
        } as never),
      );
      await handle(post(enqueueNow, devicePrincipal(device, { admittedBy: "hub-roster" })));
      await handle(post(enqueueNow, devicePrincipal(device, { agent: true })));
      expect(sent.map(({ hubIntroduced }) => hubIntroduced)).toEqual([false, false, false, true]);
    });

    it("tells a waiting move of every message a person writes, for now or a later turn, and none from an agent", async () => {
      const wrote: unknown[] = [];
      let answer = applied();
      const { handle } = setup(
        (command) => answer(command),
        undefined,
        (scope) => wrote.push(scope),
      );
      await handle(post(enqueueNow));
      await handle(post({ ...enqueueNow, timing: "next-turn" }));
      answer = applied({ paused: true });
      await handle(post(enqueueNow));
      answer = applied({ holdReason: "host-restart" });
      await handle(post(enqueueNow));
      answer = applied();
      await handle(
        post(enqueueNow, devicePrincipal("92000000-0000-4000-8000-0000000000e2", { agent: true })),
      );
      answer = applied({ status: "duplicate" });
      await handle(post(enqueueNow));
      expect(wrote).toEqual([code, code, code, code]);
    });

    it("answers the command although what it closes fails", async () => {
      const { handle } = setup(applied(), () => {
        throw new Error("The card could not be closed.");
      });
      const answered = await handle(post(enqueueNow));
      expect(answered?.status).toBe(200);
      expect(await answered?.json()).toMatchObject({ status: "applied" });
    });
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

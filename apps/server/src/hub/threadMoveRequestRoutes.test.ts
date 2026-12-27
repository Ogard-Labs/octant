import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { PERSONAL_MOVE_COMMAND_PATH } from "@octant/contracts/thread-move-requests";
import { expect, it, vi } from "vitest";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThreadMoveRequestRouteHandler } from "./threadMoveRequestRoutes";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";

function bindRemoteOwner(remote: Request, windowId: ReturnType<typeof decodeWindowId>) {
  bindPrincipalRouteContext(remote, {
    scopeId: windowId,
    principal: createRemoteDevicePrincipal({
      hostId: decodeStableHostId(randomUUID()),
      deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
      credentialGeneration: 1,
      origin: "https://example.invalid",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      admittedBy: "host-person",
    }),
  });
}

it("lists received threads only for the authenticated local window without accepting a caller scope", async () => {
  const store = new WindowAuthorityStore();
  const capability = "A".repeat(43);
  const windowId = decodeWindowId(randomUUID());
  store.register({ windowId, capability, now: 1 });
  const rows = [{ mode: "chat" as const, threadId: randomUUID(), from: "Laptop" }];
  const received = vi.fn(() => rows);
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: store,
    received,
    authorizeThread: () => false,
    now: () => 2,
  });
  const read = (token: string, query = "") =>
    route(
      new Request("http://127.0.0.1/api/thread-move-requests/received" + query, {
        headers: { "x-octant-window-capability": token },
      }),
    );
  expect((await read(""))?.status).toBe(401);
  const remote = new Request("http://127.0.0.1/api/thread-move-requests/received");
  bindRemoteOwner(remote, windowId);
  expect((await route(remote))?.status).toBe(403);
  expect((await read(capability, "?windowId=other"))?.status).toBe(401);
  expect((await read(capability, "?mode=work"))?.status).toBe(400);
  expect(received).not.toHaveBeenCalled();
  expect(await (await read(capability))?.json()).toEqual(rows);
  expect(received).toHaveBeenCalledExactlyOnceWith(windowId);
});

it("only the active local window may dismiss its own suggestion and never confirms a move", async () => {
  const store = new WindowAuthorityStore();
  const capability = "A".repeat(43);
  const windowId = decodeWindowId(randomUUID());
  store.register({ windowId, capability, now: 1 });
  const thread = { mode: "code", threadId: randomUUID() };
  const move = { requestId: randomUUID(), reason: "The tests need Linux." };
  const dismiss = vi.fn(() => true);
  const suggestion = vi.fn(() => move);
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: store,
    now: () => 2,
    proposals: { suggestion, dismiss },
    authorizeThread: (input) =>
      input.windowId === windowId && input.thread.threadId === thread.threadId,
  });
  const url = "http://127.0.0.1/api/thread-move-requests";
  const headers = { "x-octant-window-capability": capability };
  const read = await route(new Request(url + "?" + new URLSearchParams(thread), { headers }));
  expect(await read?.json()).toEqual({ status: "read", move });
  const answer = (extra: object) =>
    route(
      new Request(url + "/commands", {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "dismiss-move", thread, requestId: move.requestId, ...extra }),
      }),
    );
  expect((await answer({ confirm: true }))?.status).toBe(400);
  expect(
    await (await answer({ thread: { ...thread, threadId: randomUUID() } }))?.json(),
  ).toMatchObject({ status: "refused" });
  expect(dismiss).not.toHaveBeenCalled();
  expect(await (await answer({}))?.json()).toEqual({ status: "answered" });
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(thread, move.requestId);
});

it("only accepts phone decisions from the currently admitted full device", async () => {
  const store = new WindowAuthorityStore();
  const deviceId = Schema.decodeUnknownSync(DeviceId)(randomUUID());
  const windowId = decodeWindowId(deviceId);
  const list = vi.fn(() => []);
  const answer = vi.fn(() => true);
  const threadId = randomUUID();
  const deviceRequest = vi.fn(
    (thread: { readonly threadId: string }) => thread.threadId === threadId,
  );
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: store,
    phones: { list, answer },
    requestMove: deviceRequest,
    // A mobile session has no desktop layout. Its directly paired device is checked separately.
    authorizeThread: () => false,
  });
  const requestId = randomUUID();
  const send = (
    approved: boolean,
    admittedBy: "host-person" | "hub-roster",
    accessLevel: "read-only" | "full" = "full",
    command?: object,
  ) => {
    const request = new Request(
      "http://127.0.0.1/api/thread-move-requests/" + (command ? "commands" : "phone"),
      approved
        ? { method: "POST", body: JSON.stringify(command ?? { requestId, approve: true }) }
        : {},
    );
    bindPrincipalRouteContext(request, {
      scopeId: windowId,
      abortSignal: request.signal,
      principal: createRemoteDevicePrincipal({
        hostId: decodeStableHostId(randomUUID()),
        deviceId,
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
        credentialGeneration: 1,
        origin: "https://example.invalid",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        admittedBy,
        accessLevel,
      }),
    });
    return route(request);
  };
  expect((await send(false, "hub-roster"))?.status).toBe(403);
  expect((await send(true, "host-person", "read-only"))?.status).toBe(403);
  expect(answer).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
  expect((await send(false, "host-person"))?.status).toBe(200);
  expect(list).toHaveBeenCalledWith(deviceId);
  expect((await send(true, "host-person"))?.status).toBe(200);
  expect(answer).toHaveBeenCalledExactlyOnceWith(deviceId, requestId, true);
  const thread = { mode: "chat", threadId };
  const ask = { kind: "request-move", thread };
  const request = (body: object) => send(true, "host-person", "full", body);
  expect((await request({ ...ask, continueChat: true }))?.status).toBe(400);
  expect(
    await (await request({ ...ask, thread: { ...thread, threadId: randomUUID() } }))?.json(),
  ).toMatchObject({ status: "refused" });
  expect(await (await send(true, "host-person", "read-only", ask))?.json()).toMatchObject({
    status: "refused",
  });
  expect(await (await send(true, "hub-roster", "full", ask))?.json()).toMatchObject({
    status: "refused",
  });
  expect(deviceRequest).toHaveBeenCalledTimes(1);
  deviceRequest.mockClear();
  expect(await (await request(ask))?.json()).toMatchObject({ status: "answered" });
  expect(deviceRequest).toHaveBeenCalledExactlyOnceWith(thread, deviceId);
});

it("keeps transfer commands on an authenticated window and rejects unreviewed extra fields", async () => {
  const store = new WindowAuthorityStore();
  const capability = "A".repeat(43);
  const threadId = randomUUID();
  const command = vi.fn(async () => ({ status: "available" as const, computers: [] }));
  store.register({ windowId: decodeWindowId(randomUUID()), capability, now: 1 });
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: store,
    transfer: { command },
    authorizeThread: () => false,
    now: () => 2,
  });
  const send = (token: string, extra = {}) =>
    route(
      new Request("http://127.0.0.1" + PERSONAL_MOVE_COMMAND_PATH, {
        method: "POST",
        headers: { "x-octant-window-capability": token, "content-type": "application/json" },
        body: JSON.stringify({ kind: "inspect", threadId, ...extra }),
      }),
    );
  expect((await send(""))?.status).toBe(401);
  expect((await send(capability, { autoStart: true }))?.status).toBe(400);
  expect(command).not.toHaveBeenCalled();
  expect(await (await send(capability))?.json()).toEqual({ status: "available", computers: [] });
  expect(command).toHaveBeenCalledExactlyOnceWith(
    { kind: "inspect", threadId },
    expect.objectContaining({ kind: "local-user" }),
    expect.any(Function),
    expect.any(String),
  );
  const selection = {
    kind: "preview",
    destination: randomUUID(),
    selectedUntracked: Array.from({ length: 200 }, (_, i) => "drafts/new document " + i + ".txt"),
  };
  expect((await send("", selection))?.status).toBe(401);
  expect((await send(capability, selection))?.status).toBe(200);
  expect(command).toHaveBeenCalledTimes(2);
  const confirm = {
    kind: "confirm",
    destination: randomUUID(),
    review: "a".repeat(64),
    summarize: true,
  };
  expect((await send("", confirm))?.status).toBe(401);
  expect((await send(capability, { ...selection, summarize: true }))?.status).toBe(400);
  expect((await send(capability, { ...confirm, summaryModel: "other" }))?.status).toBe(400);
  expect((await send(capability, confirm))?.status).toBe(200);
  expect(command).toHaveBeenCalledTimes(3);
});

it("lets a Full device its person paired move a thread as itself and refuses every other caller", async () => {
  const threadId = randomUUID();
  const deviceId = Schema.decodeUnknownSync(DeviceId)(randomUUID());
  const command = vi.fn(async () => ({ status: "available" as const, computers: [] }));
  const route = createThreadMoveRequestRouteHandler({
    windowAuthorityStore: new WindowAuthorityStore(),
    transfer: { command },
    authorizeThread: () => false,
  });
  const send = (
    body: object,
    standing: Partial<Parameters<typeof createRemoteDevicePrincipal>[0]> = {},
  ) => {
    const request = new Request("http://127.0.0.1" + PERSONAL_MOVE_COMMAND_PATH, {
      method: "POST",
      body: JSON.stringify(body),
    });
    bindPrincipalRouteContext(request, {
      scopeId: decodeWindowId(deviceId),
      abortSignal: request.signal,
      principal: createRemoteDevicePrincipal({
        hostId: decodeStableHostId(randomUUID()),
        deviceId,
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
        credentialGeneration: 1,
        origin: "https://example.invalid",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        admittedBy: "host-person",
        ...standing,
      }),
    });
    return route(request);
  };
  const inspect = { kind: "inspect", threadId };
  for (const standing of [
    { accessLevel: "read-only" },
    { accessLevel: "approve-and-steer" },
    { admittedBy: "hub-roster" },
    { admittedBy: undefined },
    { origin: AGENT_ACCESS_ORIGIN },
    { origin: AGENT_ACCESS_ORIGIN, admittedBy: undefined },
  ] as const) {
    expect((await send(inspect, standing as never))?.status).toBe("origin" in standing ? 401 : 403);
  }
  // Checkpoints, Git handovers and an earlier conversation's files stay with a window.
  for (const input of [
    { kind: "list-checkpoints" },
    { kind: "continue-checkpoint", moveId: randomUUID() },
    { kind: "list-handovers" },
    { kind: "read-attachment", threadId, index: 0 },
  ])
    expect((await send(input))?.status).toBe(403);
  expect(command).not.toHaveBeenCalled();
  const review = { destination: randomUUID(), review: "a".repeat(64) };
  for (const input of [
    inspect,
    { kind: "preview", threadId, destination: review.destination },
    { kind: "confirm", threadId, ...review },
    { kind: "retry", threadId },
    { kind: "cancel", threadId },
  ]) {
    expect((await send(input))?.status).toBe(200);
    expect(command).toHaveBeenLastCalledWith(
      input,
      { kind: "remote-device", actorId: deviceId, deviceId },
      expect.any(Function),
      deviceId,
    );
  }
});

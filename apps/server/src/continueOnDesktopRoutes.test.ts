import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_ORIGIN, type ClientPrincipal } from "./clientPrincipal";
import { createContinueOnDesktopRoutes } from "./continueOnDesktopRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const path = "http://127.0.0.1:3100/api/threads/continue-on-desktop";
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const target = {
  mode: "code",
  threadId: randomUUID(),
  diff: { checkoutId: randomUUID(), path: "src/app.ts" },
};
const device = {
  kind: "remote-device",
  admittedBy: "host-person",
  deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()),
  hostId: Schema.decodeUnknownSync(StableHostId)(randomUUID()),
  sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
  credentialGeneration: 1,
  protocolVersion: 1,
  capabilityDigest: "a".repeat(64),
  origin: "https://phone.test",
} as const;

function setup() {
  const store = new WindowAuthorityStore();
  store.register({ windowId: decodeWindowId(randomUUID()), capability, now: Date.now() });
  const session = new AbortController();
  const resolve = vi.fn(async (): Promise<{ title: string } | undefined> => ({ title: "Build" }));
  const changed = vi.fn();
  const phones = vi.fn(() => [
    {
      device_id: device.deviceId,
      host_id: device.hostId,
      credential_generation: 1,
      device_label: "Phone",
    },
  ]);
  const leavesNoTrace = vi.fn(() => false);
  const routes = createContinueOnDesktopRoutes({
    leavesNoTrace,
    windowAuthorityStore: store,
    resolve,
    changed,
    phones,
  });
  async function post(
    body: unknown,
    principal: ClientPrincipal | undefined,
    window = false,
    phone = false,
  ) {
    const request = new Request(
      phone ? path.replace("desktop", "phone") : path + (window ? "/window" : ""),
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "content-type": "application/json",
          ...(principal === undefined ? { "x-octant-window-capability": capability } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    if (principal !== undefined)
      bindPrincipalRouteContext(request, {
        principal,
        scopeId: decodeWindowId(
          principal.kind === "remote-device" ? principal.deviceId : device.deviceId,
        ),
        abortSignal: session.signal,
      });
    const response = await routes(request);
    if (response === undefined) throw Error("No route");
    return response;
  }
  return {
    post,
    leavesNoTrace,
    session,
    resolve,
    changed,
    phones,
    take: () => post({ kind: "take" }, undefined, true),
    window: (body: unknown) => post(body, undefined, true),
    phone: (body?: unknown, principal: ClientPrincipal = device) =>
      post(body, principal, false, true),
  };
}

describe("Continue on phone", () => {
  const send = { kind: "offer", deviceId: device.deviceId, target };
  it("offers a location only to the chosen pairing and opens it once after checking it again", async () => {
    const f = setup();
    expect(await (await f.window({ kind: "phones" })).json()).toEqual([]);
    expect((await f.window(send)).status).toBe(404);
    expect((await f.phone()).status).toBe(204);
    expect(await (await f.window({ kind: "phones" })).json()).toEqual([
      { deviceId: device.deviceId, name: "Phone" },
    ]);
    expect(await (await f.window(send)).json()).toEqual({ status: "offered" });
    const offer = await (await f.phone()).json();
    expect(offer).toEqual({ requestId: expect.any(String), destination: "diff", title: "Build" });
    const open = { kind: "open", requestId: offer.requestId };
    for (const other of [
      { ...device, deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()) },
      { ...device, hostId: Schema.decodeUnknownSync(StableHostId)(randomUUID()) },
      { ...device, credentialGeneration: 2 },
    ]) {
      expect((await f.phone(undefined, other)).status).not.toBe(200);
      expect((await f.phone(open, other)).status).not.toBe(200);
    }
    expect(await (await f.phone(open)).json()).toEqual({ target, title: "Build" });
    expect(f.resolve).toHaveBeenLastCalledWith(device.deviceId, target, "phone");
    expect((await f.phone(open)).status).toBe(404);
    expect((await f.phone()).status).toBe(204);
  });
  it("rejects remote senders, restricted receivers, and anything beyond a location", async () => {
    const f = setup();
    expect((await f.post(send, device, true)).status).toBe(403);
    await f.phone();
    await f.window(send);
    f.resolve.mockClear();
    expect((await f.phone(send)).status).toBe(400);
    for (const principal of [
      { ...device, accessLevel: "read-only" as const },
      { ...device, accessLevel: "approve-and-steer" as const },
      { ...device, admittedBy: "hub-roster" as const },
      { ...device, origin: AGENT_ACCESS_ORIGIN },
    ])
      expect((await f.phone(undefined, principal)).status).toBe(403);
    expect((await f.window({ ...send, target: { ...target, draft: "secret" } })).status).toBe(400);
    expect((await f.window({ ...send, hostId: device.hostId })).status).toBe(400);
    expect((await f.window({ ...send, deviceId: randomUUID() })).status).toBe(404);
    expect(f.resolve).not.toHaveBeenCalled();
  });
  it("drops dismissed, superseded, stale and disconnected offers", async () => {
    const f = setup();
    await f.phone();
    async function offer() {
      expect((await f.window(send)).status).toBe(200);
      return { kind: "open", requestId: (await (await f.phone()).json()).requestId };
    }
    const first = await offer();
    const second = await offer();
    expect((await f.phone(first)).status).toBe(404);
    expect((await f.phone({ ...second, kind: "dismiss" })).status).toBe(204);
    expect((await f.phone(second)).status).toBe(404);
    const stale = await offer();
    f.resolve.mockResolvedValueOnce(undefined);
    expect((await f.phone(stale)).status).toBe(404);
    const revoked = await offer();
    f.phones.mockReturnValue([]);
    expect((await f.phone(revoked)).status).not.toBe(200);
    expect((await f.window(send)).status).toBe(404);
  });
  it("expires a waiting offer after one minute even if the phone was locked", async () => {
    vi.useFakeTimers();
    try {
      const f = setup();
      await f.phone();
      await f.window(send);
      const offer = await (await f.phone()).json();
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await f.phone()).status).toBe(204);
      expect((await f.phone({ kind: "open", requestId: offer.requestId })).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Continue on desktop", () => {
  it("offers the exact checkout file once and checks again before a local window opens it", async () => {
    const f = setup();
    const answer = f.post(target, device);
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce());
    const offer = await (await f.take()).json();
    expect(offer).toMatchObject({ title: "Build", requestId: expect.any(String) });
    expect(await (await answer).json()).toEqual({ status: "offered" });
    expect((await f.take()).status).toBe(204);
    const open = { kind: "open", requestId: offer.requestId };
    expect(await (await f.post(open, undefined, true)).json()).toEqual({ target, title: "Build" });
    expect((await f.post(open, undefined, true)).status).toBe(404);
    expect(f.resolve).toHaveBeenCalledWith(expect.any(String), target, "desktop");
  });
  it("offers a design only from a window, and only to the chosen phone", async () => {
    const f = setup();
    const design = {
      mode: "work",
      threadId: target.threadId,
      canvas: { canvasId: randomUUID(), blockId: "site" },
    };
    const send = { kind: "offer", deviceId: device.deviceId, target: design };
    // A phone never sends a design to the computer.
    expect((await f.post(design, device)).status).toBe(400);
    expect(f.changed).not.toHaveBeenCalled();
    await f.phone();
    f.resolve.mockResolvedValueOnce(undefined);
    expect((await f.window(send)).status).toBe(404);
    expect(await (await f.window(send)).json()).toEqual({
      status: "offered",
    });
    const offer = await (await f.phone()).json();
    expect(offer).toEqual({ requestId: expect.any(String), destination: "design", title: "Build" });
    expect(await (await f.phone({ kind: "open", requestId: offer.requestId })).json()).toEqual({
      target: design,
      title: "Build",
    });
    expect(f.resolve).toHaveBeenLastCalledWith(device.deviceId, design, "phone");
  });
  it("only accepts a directly paired Full device, a strict target and a local receiver", async () => {
    const f = setup();
    for (const principal of [
      undefined,
      { ...device, accessLevel: "read-only" as const },
      { ...device, accessLevel: "approve-and-steer" as const },
      { ...device, admittedBy: "hub-roster" as const },
      { ...device, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      expect((await f.post(target, principal)).status).toBe(403);
    }
    expect((await f.post({ kind: "take" }, device, true)).status).toBe(403);
    for (const bad of [
      { ...target, prompt: "no" },
      { ...target, mode: "chat" },
      { ...target, turnId: randomUUID() },
      { ...target, diff: { ...target.diff, path: "../outside" } },
    ]) {
      expect((await f.post(bad, device)).status).toBe(400);
    }
    expect(f.changed).not.toHaveBeenCalled();
  });
  it("never offers a missing target or opens one removed after the offer", async () => {
    const f = setup();
    f.resolve.mockResolvedValueOnce(undefined);
    expect((await f.post(target, device)).status).toBe(404);
    expect(f.changed).not.toHaveBeenCalled();
    const answer = f.post({ mode: "work", threadId: randomUUID(), turnId: randomUUID() }, device);
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce());
    const offer = await (await f.take()).json();
    await answer;
    f.resolve.mockResolvedValueOnce(undefined);
    expect(
      (await f.post({ kind: "open", requestId: offer.requestId }, undefined, true)).status,
    ).toBe(404);
  });
  it("does not replay an unanswered request when a desktop returns", async () => {
    vi.useFakeTimers();
    try {
      const f = setup();
      const answer = f.post({ mode: "chat", threadId: randomUUID() }, device);
      await vi.advanceTimersByTimeAsync(10000);
      expect((await answer).status).toBe(503);
      expect((await f.take()).status).toBe(204);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("private continuation", () => {
  const draftText = "  Keep this unfinished\n";
  const visit = {
    kind: "workspace",
    action: "visit",
    mode: "code",
    threadId: target.threadId,
    view: "conversation",
  };
  it("keeps the draft out of notices and ordinary opens, releasing it once on explicit acceptance", async () => {
    const f = setup();
    await f.phone();
    const send = { kind: "offer", deviceId: device.deviceId, target, draftText };
    expect((await f.window(send)).status).toBe(200);
    const peek = await (await f.phone()).json();
    expect(peek).toEqual({
      title: "Build",
      destination: "diff",
      requestId: expect.any(String),
      hasDraft: true,
    });
    expect(await (await f.phone({ kind: "open", requestId: peek.requestId })).json()).toEqual({
      target,
      title: "Build",
    });
    await f.window(send);
    const accept = {
      kind: "open-with-draft",
      requestId: (await (await f.phone()).json()).requestId,
    };
    expect(await (await f.phone(accept)).json()).toEqual({ target, title: "Build", draftText });
    expect((await f.phone(accept)).status).toBe(404);
    expect((await f.window({ ...send, draftText: "   " })).status).toBe(400);
    expect((await f.window({ ...send, draftText: "x".repeat(17000) })).status).toBe(413);
  });

  it("releases phone text once to the window that accepts the draft", async () => {
    const f = setup();
    const answer = f.post({ kind: "offer", target, draftText }, device);
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce());
    const { requestId } = await (await f.take()).json();
    expect((await answer).status).toBe(200);
    const accept = { kind: "open-with-draft", requestId };
    expect(await (await f.window(accept)).json()).toEqual({ title: "Build", target, draftText });
    expect((await f.window(accept)).status).toBe(404);
  });

  it("rechecks the original full pairing even after a desktop has taken the offer", async () => {
    const f = setup();
    const answer = f.post({ kind: "offer", target, draftText }, device);
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce());
    const peek = await (await f.take()).json();
    expect(peek).toEqual({
      title: "Build",
      destination: "diff",
      requestId: expect.any(String),
      hasDraft: true,
    });
    expect((await answer).status).toBe(200);
    f.phones.mockReturnValue([]);
    expect((await f.window({ kind: "open-with-draft", requestId: peek.requestId })).status).toBe(
      404,
    );
  });

  it("never exposes another phone’s visits or a previous generation’s choice", async () => {
    const f = setup();
    const other = { ...device, deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()) };
    const phone = {
      device_id: device.deviceId,
      host_id: device.hostId,
      credential_generation: 1,
      device_label: "Phone",
    };
    f.phones.mockReturnValue([
      phone,
      { ...phone, device_id: other.deviceId, device_label: "Tablet" },
    ]);
    const enable = { ...visit, action: "enable" };
    await f.phone(enable);
    expect(await (await f.phone(enable, other)).json()).toEqual({ enabled: true });
    const desktop = await (await f.window(enable)).json();
    expect(desktop.lastDevice).toBe("Tablet");
    expect((await f.phone({ kind: "resume", requestId: desktop.recent.requestId })).status).toBe(
      404,
    );
    f.phones.mockReturnValue([{ ...phone, credential_generation: 2 }]);
    expect(
      await (
        await f.phone({ kind: "workspace-status" }, { ...device, credentialGeneration: 2 })
      ).json(),
    ).toEqual({ enabled: false });
    expect(await (await f.window({ ...visit, action: "read" })).json()).toEqual({ enabled: true });
  });

  it("remembers a Project view only for participating devices and drops revoked or private locations", async () => {
    const f = setup();
    const enable = { ...visit, action: "enable" };
    const read = { ...visit, action: "read" };
    expect(await (await f.phone(visit)).json()).toEqual({ enabled: false });
    expect(await (await f.window(enable)).json()).toEqual({ enabled: true });
    expect(await (await f.phone(read)).json()).toEqual({ enabled: false });
    expect(await (await f.phone({ ...enable, view: "review" })).json()).toMatchObject({
      enabled: true,
      lastDevice: "Desktop",
    });
    const result = await (await f.window(read)).json();
    expect(result).toMatchObject({
      enabled: true,
      lastDevice: "Phone",
      recent: { title: "Build", device: "Phone", view: "review" },
    });
    const resume = { kind: "resume", requestId: result.recent.requestId };
    expect((await f.phone(resume)).status).toBe(404);
    expect(await (await f.window(resume)).json()).toMatchObject({
      title: "Build",
      target: { mode: "code", threadId: target.threadId },
      view: "review",
    });
    expect((await f.phone({ ...visit, draftText })).status).toBe(400);
    expect((await f.phone({ ...visit, device: "Desktop" })).status).toBe(400);
    expect((await f.phone(read, { ...device, admittedBy: "hub-roster" })).status).toBe(403);
    f.leavesNoTrace.mockReturnValue(true);
    expect((await f.window(resume)).status).toBe(404);
    f.leavesNoTrace.mockReturnValue(false);
    await f.phone(visit);
    f.phones.mockReturnValue([]);
    expect(await (await f.window(read)).json()).toEqual({ enabled: true });
    expect((await f.window(resume)).status).toBe(404);
    expect(await (await f.window({ ...visit, action: "disable" })).json()).toEqual({
      enabled: false,
    });
  });
});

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
  const routes = createContinueOnDesktopRoutes({ windowAuthorityStore: store, resolve, changed });
  async function post(body: unknown, principal: ClientPrincipal | undefined, window = false) {
    const request = new Request(path + (window ? "/window" : ""), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(principal === undefined ? { "x-octant-window-capability": capability } : {}),
      },
      body: JSON.stringify(body),
    });
    if (principal !== undefined)
      bindPrincipalRouteContext(request, {
        principal,
        scopeId: decodeWindowId(device.deviceId),
        abortSignal: session.signal,
      });
    const response = await routes(request);
    if (response === undefined) throw Error("No route");
    return response;
  }
  return { post, session, resolve, changed, take: () => post({ kind: "take" }, undefined, true) };
}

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
    expect(f.resolve).toHaveBeenCalledWith(expect.any(String), target);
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

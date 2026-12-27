import { randomUUID } from "node:crypto";
import { decodeWindowId } from "@octant/contracts";
import {
  DeviceId,
  RemoteSessionId,
  decodeStableHostId,
  type DeviceAccessLevel,
} from "@octant/contracts/remote-access";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
} from "@octant/contracts/thread-visitor-links";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThreadVisitorLinkRouteHandler } from "./threadVisitorLinkRoutes";

const threadId = randomUUID();
const thread = { mode: "code" as const, threadId };
const deviceId = Schema.decodeUnknownSync(DeviceId)(randomUUID());
const linkId = "a".repeat(22);
const otherLinkId = "b".repeat(22);
const capability = "A".repeat(43);

interface Standing {
  readonly admittedBy?: "host-person" | "hub-roster" | undefined;
  readonly accessLevel?: DeviceAccessLevel;
  readonly origin?: string;
}

function setup(personDevice: (id: string) => boolean = (id) => id === deviceId) {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: decodeWindowId(randomUUID()), capability, now: 1 });
  const share = vi.fn(async () => ({
    status: "shared" as const,
    linkId,
    url: `https://hub.example/v/${linkId}#k=${"s".repeat(43)}`,
    expiresAt: 10,
    published: true,
  }));
  const stop = vi.fn(async () => ({ status: "stopped" as const }));
  const link = { scope: "read" as const, expiresAt: 10, opened: false };
  const route = createThreadVisitorLinkRouteHandler({
    windowAuthorityStore,
    personDevice,
    now: () => 2,
    visitors: {
      setup: () => "ready",
      view: () => ({
        published: true,
        links: [
          { ...link, ...thread, linkId },
          { ...link, mode: "chat", threadId: randomUUID(), linkId: otherLinkId },
        ],
      }),
      share,
      stop,
    },
  });
  const request = (path: string, body?: object, token?: string) =>
    new Request("http://127.0.0.1" + path, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
      headers: token === undefined ? {} : { "x-octant-window-capability": token },
    });
  const asDevice = (path: string, body?: object, standing: Standing = {}) => {
    const sent = request(path, body);
    bindPrincipalRouteContext(sent, {
      scopeId: decodeWindowId(deviceId),
      abortSignal: sent.signal,
      principal: createRemoteDevicePrincipal({
        hostId: decodeStableHostId(randomUUID()),
        deviceId,
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
        credentialGeneration: 1,
        origin: "https://example.invalid",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        admittedBy: "host-person",
        ...(standing as object),
      }),
    });
    return route(sent);
  };
  return { route, request, asDevice, share, stop };
}

const listPath = `${THREAD_VISITOR_LINKS_PATH}?mode=code&threadId=${threadId}`;
const calls = [
  [listPath, undefined],
  [THREAD_VISITOR_LINK_SHARE_PATH, { ...thread, lifetimeMs: 3_600_000 }],
  [THREAD_VISITOR_LINK_STOP_PATH, { ...thread, linkId }],
] as const;

describe("a thread's visitor links", () => {
  it("serves the host's person at a window and on a device they paired at Full", async () => {
    const { route, request, asDevice, share, stop } = setup();
    const read = await asDevice(listPath);
    expect(read?.headers.get("cache-control")).toBe("no-store");
    // Another thread's link never leaves the host here.
    expect(await read?.json()).toEqual({
      setup: "ready",
      published: true,
      links: [{ linkId, scope: "read", expiresAt: 10, opened: false }],
    });
    for (const [path, body] of calls) expect((await asDevice(path, body))?.status).toBe(200);
    const device = { kind: "remote-device", deviceId };
    expect(share).toHaveBeenLastCalledWith(
      { ...thread, lifetimeMs: 3_600_000, scope: "read" },
      device,
    );
    expect(stop).toHaveBeenLastCalledWith(linkId, device);
    for (const [path, body] of calls)
      expect((await route(request(path, body, capability)))?.status).toBe(200);
    expect(share).toHaveBeenLastCalledWith(expect.anything(), { kind: "local-window" });
    expect(stop).toHaveBeenLastCalledWith(linkId, { kind: "local-window" });
  });

  it("refuses a restricted, hub-introduced, unproved, agent or unregistered caller", async () => {
    const { route, request, asDevice, share, stop } = setup();
    for (const [path, body] of calls) {
      expect((await route(request(path, body)))?.status).toBe(401);
      for (const standing of [
        { accessLevel: "read-only" },
        { accessLevel: "approve-and-steer" },
        { admittedBy: "hub-roster" },
        { admittedBy: undefined },
        { origin: AGENT_ACCESS_ORIGIN },
      ] as const)
        expect((await asDevice(path, body, standing))?.status).toBe(403);
    }
    // The session says Full, and the host no longer lists the device.
    const revoked = setup(() => false);
    for (const [path, body] of calls)
      expect((await revoked.asDevice(path, body))?.status).toBe(403);
    for (const spy of [share, stop, revoked.share, revoked.stop])
      expect(spy).not.toHaveBeenCalled();
  });

  it("takes only a read link for one thread, and stops only that thread's link", async () => {
    const { asDevice, share, stop } = setup();
    for (const body of [
      { ...thread },
      { ...thread, lifetimeMs: 8 * 24 * 3_600_000 },
      { ...thread, lifetimeMs: 3_600_000, scope: "comment" },
      { mode: "code", threadId: "not-an-id", lifetimeMs: 3_600_000 },
    ])
      expect((await asDevice(THREAD_VISITOR_LINK_SHARE_PATH, body))?.status).toBe(400);
    expect((await asDevice(THREAD_VISITOR_LINKS_PATH))?.status).toBe(400);
    expect(share).not.toHaveBeenCalled();
    const other = await asDevice(THREAD_VISITOR_LINK_STOP_PATH, { ...thread, linkId: otherLinkId });
    expect(await other?.json()).toEqual({ status: "refused", kind: "unknown-link" });
    expect(stop).not.toHaveBeenCalled();
  });
});

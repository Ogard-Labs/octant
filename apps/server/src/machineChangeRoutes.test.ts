import { decodeWindowId } from "@octant/contracts";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { MachineChangeFeed } from "./machineChangeFeed";
import { createMachineChangeRouteHandler } from "./machineChangeRoutes";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("Machine change route", () => {
  it("streams bounded invalidations from the authenticated cursor", async () => {
    const subscribe = vi.fn(async function* () {
      yield { kind: "changed" as const, sequence: 5, topics: ["work-navigation" as const] };
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createMachineChangeRouteHandler({
      feed: { subscribe },
      windowAuthorityStore: store,
      now: () => 1,
    });

    const response = await route(
      new Request("http://127.0.0.1/api/machine/changes?afterSequence=4", {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toContain('"topics":["work-navigation"]');
    expect(subscribe).toHaveBeenCalledWith({ afterSequence: 4, signal: expect.any(AbortSignal) });
  });

  it("passes a cursor's epoch to the feed and refuses a malformed one", async () => {
    const subscribe = vi.fn(async function* () {
      yield { kind: "snapshot-required" as const, sequence: 0, epoch: "new-process" };
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createMachineChangeRouteHandler({
      feed: { subscribe },
      windowAuthorityStore: store,
      now: () => 1,
    });
    const request = (query: string) =>
      route(
        new Request(`http://127.0.0.1/api/machine/changes?${query}`, {
          headers: { "x-octant-window-capability": capability },
        }),
      );

    const response = await request("afterSequence=4&epoch=old-process");
    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toContain('"epoch":"new-process"');
    expect(subscribe).toHaveBeenCalledWith({
      afterSequence: 4,
      epoch: "old-process",
      signal: expect.any(AbortSignal),
    });
    expect((await request("afterSequence=4&epoch=not%20valid"))?.status).toBe(400);
    expect((await request("afterSequence=4&other=1"))?.status).toBe(400);
  });

  it("keeps allowed renderer origins visible on authorization failures", async () => {
    const route = createMachineChangeRouteHandler({
      feed: { subscribe: async function* () {} },
      windowAuthorityStore: new WindowAuthorityStore(),
      now: () => 1,
    });

    const response = await route(
      new Request("http://127.0.0.1/api/machine/changes?afterSequence=0", {
        headers: {
          origin: "http://127.0.0.1:5173",
          "x-octant-window-capability": capability,
        },
      }),
    );

    expect(response?.status).toBe(401);
    expect(response?.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
  });

  describe("followed by a paired device", () => {
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const device = (input: {
      readonly admittedBy?: "host-person";
      readonly accessLevel?: "read-only";
      readonly origin?: string;
    }) =>
      createRemoteDevicePrincipal({
        hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
        deviceId: deviceId as DeviceId,
        credentialGeneration: 1,
        origin: input.origin ?? "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
        ...(input.admittedBy === undefined ? {} : { admittedBy: input.admittedBy }),
        ...(input.accessLevel === undefined ? {} : { accessLevel: input.accessLevel }),
      });
    const remoteRequest = (
      principal: ReturnType<typeof device>,
      lifetime?: AbortSignal,
    ): Request => {
      const request = new Request("http://127.0.0.1/api/machine/changes?afterSequence=0");
      bindPrincipalRouteContext(request, {
        principal,
        scopeId: decodeWindowId(deviceId),
        ...(lifetime === undefined ? {} : { abortSignal: lifetime }),
      });
      return request;
    };
    const setup = () => {
      const feed = new MachineChangeFeed();
      const store = new WindowAuthorityStore();
      store.register({ windowId, capability, now: 0 });
      return {
        feed,
        route: createMachineChangeRouteHandler({
          feed,
          windowAuthorityStore: store,
          now: () => 1,
        }),
      };
    };

    it("lets a device the host's person paired follow the feed and hear a thread start", async () => {
      const { feed, route } = setup();
      const response = await route(remoteRequest(device({ admittedBy: "host-person" })));
      expect(response?.status).toBe(200);
      const reader = response?.body?.getReader();
      // An empty line comes at once, since the headers wait for the first bytes.
      expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("\n");
      const first = reader?.read();
      feed.publish(["code-navigation"]);
      const chunk = await first;
      expect(new TextDecoder().decode(chunk?.value)).toContain('"topics":["code-navigation"]');
      await reader?.cancel();
    });

    it("refuses a device paired below Full, a hub-introduced device and an agent grant", async () => {
      const { route } = setup();
      for (const principal of [
        device({ admittedBy: "host-person", accessLevel: "read-only" }),
        device({}),
        device({ origin: AGENT_ACCESS_ORIGIN }),
      ]) {
        const response = await route(remoteRequest(principal));
        expect(response?.status).toBe(403);
        expect(await response?.json()).toMatchObject({ category: "unauthorized" });
      }
    });

    it("ends the open feed when the device's session is revoked", async () => {
      const { route } = setup();
      const revoke = new AbortController();
      const response = await route(
        remoteRequest(device({ admittedBy: "host-person" }), revoke.signal),
      );
      const reader = response?.body?.getReader();
      await reader?.read();
      const pending = reader?.read();
      revoke.abort();
      expect((await pending)?.done).toBe(true);
    });

    it("tells a ninth paired device the feed is busy while a local window still subscribes", async () => {
      const { route } = setup();
      const held = [];
      for (let i = 0; i < 8; i += 1) {
        const response = await route(remoteRequest(device({ admittedBy: "host-person" })));
        expect(response?.status).toBe(200);
        held.push(response);
      }
      const ninth = await route(remoteRequest(device({ admittedBy: "host-person" })));
      expect(ninth?.status).toBe(503);
      expect(ninth?.headers.get("retry-after")).toBe("30");
      expect(await ninth?.json()).toMatchObject({ category: "unavailable" });

      const local = await route(
        new Request("http://127.0.0.1/api/machine/changes?afterSequence=0", {
          headers: { "x-octant-window-capability": capability },
        }),
      );
      expect(local?.status).toBe(200);

      // A follower that leaves frees its slot for the next device.
      await held[0]?.body?.cancel();
      const again = await route(remoteRequest(device({ admittedBy: "host-person" })));
      expect(again?.status).toBe(200);
      await again?.body?.cancel();
      await local?.body?.cancel();
      for (const response of held.slice(1)) await response?.body?.cancel();
    });
  });
});

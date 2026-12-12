import { describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createHubUsageRouteHandler, HUB_MEMBERS_USAGE_PATH } from "./hubUsageRoutes";

const windowId = decodeWindowId("11111111-1111-4111-8111-111111111111");
const capability = "A".repeat(43);

function makeStore() {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 1 });
  return store;
}

describe("paired combined hub usage route", () => {
  it("returns connected spokes' usage to a local window and a Full host-person paired device", async () => {
    const readMembersUsage = vi.fn(async () => ({
      status: "read" as const,
      members: [],
    }));
    const handler = createHubUsageRouteHandler({
      readMembersUsage,
      windowAuthorityStore: makeStore(),
      now: () => 2,
    });

    const local = await handler(
      new Request(`http://127.0.0.1${HUB_MEMBERS_USAGE_PATH}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(local?.status).toBe(200);
    expect(await local?.json()).toEqual({ members: [] });

    const fullPaired = new Request(`http://127.0.0.1${HUB_MEMBERS_USAGE_PATH}`);
    bindPrincipalRouteContext(fullPaired, {
      principal: {
        kind: "remote-device",
        hostId: "11111111-1111-4111-8111-111111111110",
        deviceId: "22222222-2222-4222-8222-222222222222",
        credentialGeneration: 1,
        sessionId: "33333333-3333-4333-8333-333333333333",
        origin: "https://octant.local:8443",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        admittedBy: "host-person",
      } as never,
      scopeId: windowId,
    });
    const pairedResponse = await handler(fullPaired);
    expect(pairedResponse?.status).toBe(200);
    expect(readMembersUsage).toHaveBeenCalledTimes(2);
  });

  it("refuses read-only, approve-and-steer, hub-introduced, and agent-grant sessions", async () => {
    const readMembersUsage = vi.fn(async () => ({ status: "read" as const, members: [] }));
    const handler = createHubUsageRouteHandler({
      readMembersUsage,
      windowAuthorityStore: makeStore(),
      now: () => 2,
    });

    const deniedPrincipals = [
      { kind: "remote-device", admittedBy: "host-person", accessLevel: "read-only" },
      { kind: "remote-device", admittedBy: "host-person", accessLevel: "approve-and-steer" },
      { kind: "remote-device", admittedBy: "hub-roster" },
      { kind: "remote-device", origin: "octant-agent-access" },
    ] as const;

    for (const principal of deniedPrincipals) {
      const req = new Request(`http://127.0.0.1${HUB_MEMBERS_USAGE_PATH}`);
      bindPrincipalRouteContext(req, {
        principal: {
          deviceId: "22222222-2222-4222-8222-222222222222",
          sessionId: "33333333-3333-4333-8333-333333333333",
          ...principal,
        } as never,
        scopeId: windowId,
      });
      const res = await handler(req);
      expect(res?.status).toBe(403);
    }
    expect(readMembersUsage).not.toHaveBeenCalled();
  });

  it("returns 409 when this host is not the acting hub", async () => {
    const handler = createHubUsageRouteHandler({
      readMembersUsage: async () => ({
        status: "refused",
        kind: "hub-role-off",
      }),
      windowAuthorityStore: makeStore(),
      now: () => 2,
    });

    const response = await handler(
      new Request(`http://127.0.0.1${HUB_MEMBERS_USAGE_PATH}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(409);
  });
});

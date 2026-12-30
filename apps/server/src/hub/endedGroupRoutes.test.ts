import { afterEach, expect, it } from "vitest";
import { HubTestNetwork, startHubTestHost } from "./hubHost.test-support";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, signHubLinkRequest } from "./hubLink";
import { createPinnedHubTransport } from "./pinnedHubTransport";
import { PERSON_MEMORY_SYNC_PATH } from "@octant/contracts/person-memory";
import { PERSONAL_MOVE_PATH } from "@octant/contracts/thread-move-requests";
import { createRemoteRoutePolicy, REMOTE_HUB_LINK_ROUTE_IDS } from "../remoteRoutePolicy";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it("refuses an older computer and an older phone app that still ask over a group's routes, and changes nothing", async () => {
  const network = new HubTestNetwork();
  const older = await startHubTestHost({
    name: "Older",
    address: "100.101.102.103",
    network,
    cleanups,
  });
  const here = await startHubTestHost({
    name: "Laptop",
    address: "100.101.102.104",
    network,
    cleanups,
  });
  const fetch = createPinnedHubTransport(network.network)({
    origin: here.origin,
    pin: here.listener.tlsPin ?? "",
  });
  const before = JSON.stringify([
    here.state.load(),
    here.administration.listDevices(),
    here.direct.inventory(),
  ]);

  for (const [method, path, status, kind] of [
    // What a group's coordinator pushed to and asked of its members.
    ["PUT", "/api/hub/roster", 401, "not-a-spoke"],
    ["GET", "/api/hub/status", 401, "not-a-spoke"],
    ["GET", "/api/hub/usage", 401, "not-a-spoke"],
    ["POST", "/api/hub/wake-nudge", 401, "not-a-spoke"],
    ["POST", "/api/hub/push-grant", 401, "not-a-spoke"],
    ["POST", "/api/hub/provision-offer", 401, "not-a-spoke"],
    ["POST", "/api/hub/guest", 401, "not-a-spoke"],
    ["GET", `/api/hub/relay/${"a".repeat(64)}`, 401, "not-a-spoke"],
    // What a member, a standby or a phone asked of the coordinator.
    ["POST", "/api/hub/join", 403, "hub-role-off"],
    ["POST", "/api/hub/leave", 403, "hub-role-off"],
    ["GET", "/api/hub/heartbeat", 403, "hub-role-off"],
    ["GET", "/api/hub/guest-roster", 403, "hub-role-off"],
    ["POST", "/api/hub/push", 403, "hub-role-off"],
    ["GET", "/api/hub/owner/alerts", 403, "hub-role-off"],
    ["POST", "/api/hub/owner/challenge", 403, "hub-role-off"],
  ] as const) {
    const body = method === "GET" ? "" : "{}";
    const response = await fetch(`${here.origin}${path}`, {
      method,
      headers: {
        [HUB_LINK_HEADER]: signHubLinkRequest({
          signHostPayload: older.signHostPayload,
          senderMemberId: older.hostId,
          recipientMemberId: here.hostId,
          method,
          path,
          body,
          now: Date.now(),
        }),
        [HUB_PEER_KEY_HEADER]: older.hostPublicKey,
        ...(body === "" ? {} : { "content-type": "application/json" }),
      },
      ...(body === "" ? {} : { body }),
    });
    expect(response.status, `${method} ${path}`).toBe(status);
    expect(await response.json(), `${method} ${path}`).toEqual({ status: "refused", kind });
  }

  expect(
    JSON.stringify([here.state.load(), here.administration.listDevices(), here.direct.inventory()]),
  ).toBe(before);
});

it("keeps the routes of linked computers that share the prefix on their own entries", () => {
  const origin = "https://100.101.102.103:8443";
  const policy = createRemoteRoutePolicy({ origin });
  const routeOf = (path: string) => {
    const decision = policy.inspect(
      new Request(`${origin}${path}`, {
        method: "POST",
        headers: { host: new URL(origin).host, "content-type": "application/json" },
        body: "{}",
      }),
    );
    return decision.kind === "allow" ? decision.route?.id : decision.kind;
  };
  expect(routeOf(PERSONAL_MOVE_PATH)).toBe(REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsMove);
  expect(routeOf(PERSON_MEMORY_SYNC_PATH)).toBe(REMOTE_HUB_LINK_ROUTE_IDS.personMemory);
  expect(routeOf("/api/hub/join")).toBe(REMOTE_HUB_LINK_ROUTE_IDS.endedGroup);
});

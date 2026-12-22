import { describe, expect, it, vi } from "vitest";
import type { RemoteSessionBridgeState } from "@octant/client-runtime";
import { createStableTransports, type TransportSlot } from "./stableTransports";

const ready: RemoteSessionBridgeState = { kind: "ready", hostId: "h", displayName: "Host" };
const stale: RemoteSessionBridgeState = { kind: "idle" };

function connection(hostId = "a") {
  const session = { hostId };
  const identity = {
    hostId,
    hostKeyFingerprint: "key",
    deviceId: "device",
    credentialGeneration: 1,
  };
  return {
    session: () => session,
    renewIfSpent: async () => undefined,
    identity,
    deviceIdentity: () => identity,
    authenticatedFetch: vi.fn(async () => new Response("ok")),
  };
}

function slot(
  hostId: string,
  state: RemoteSessionBridgeState,
  live: ReturnType<typeof connection> | undefined,
): TransportSlot {
  const current = state.kind === "ready" ? { ...state, hostId } : state;
  return {
    registration: { hostId, hostKeyFingerprint: "key", credentialGeneration: 1 },
    bridge: { connection: () => live, getState: () => current },
    state: current,
  };
}

describe("stable transports", () => {
  it("never sends a request to a different signed-in computer, even through a cached transport", async () => {
    const build = createStableTransports();
    const live = connection();
    const a = slot("a", ready, live);
    const [transport] = build([a]);
    if (!transport) throw new Error("Expected a paired transport");
    expect(build([{ ...a, state: ready }])).toEqual([]);
    live.session().hostId = "b";
    expect(build([a])).toEqual([]);
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/host-control/update",
    });
    expect(response.status).toBe(403);
    expect(live.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("rejects an update from the previous session even without a connection tick", async () => {
    const build = createStableTransports();
    const live = connection();
    const a = slot("a", ready, live);
    const [old] = build([a]);
    const next = { hostId: "a" };
    live.session = () => next;
    const request = { method: "POST", path: "/api/host-control/update" };
    expect((await old?.authenticatedFetch(request))?.status).toBe(401);
    expect(live.authenticatedFetch).not.toHaveBeenCalled();
    const [current] = build([a]);
    expect((await current?.authenticatedFetch(request))?.status).toBe(200);
  });

  it("uses the live identity and refuses a stale transport after re-pairing", async () => {
    const build = createStableTransports();
    const a = connection();
    expect(build([slot("other", ready, a)])).toHaveLength(0);
    const [transport] = build([slot("a", ready, a)]);
    a.identity.hostKeyFingerprint = "different";
    await expect(
      transport?.authenticatedFetch({ method: "POST", path: "/api/host-control/update" }),
    ).rejects.toThrow("changed");
    expect(a.authenticatedFetch).not.toHaveBeenCalled();
    expect(build([slot("a", ready, a)])).toHaveLength(0);
  });

  it("ignores answers that outlive the authenticated pairing", async () => {
    const live = connection();
    const transport = createStableTransports()([slot("a", ready, live)])[0];
    const deferred = Promise.withResolvers<Response>();
    live.authenticatedFetch.mockReturnValueOnce(deferred.promise);
    const answer = transport?.authenticatedFetch({
      method: "POST",
      path: "/api/host-control/update",
    });
    await vi.waitFor(() => expect(live.authenticatedFetch).toHaveBeenCalledOnce());
    live.identity.credentialGeneration++;
    deferred.resolve(new Response("old"));
    await expect(answer).rejects.toThrow("changed");
  });

  it("keeps the same transports array across emits with unchanged connections", () => {
    const build = createStableTransports();
    const a = connection();
    const first = build([slot("a", ready, a)]);
    const second = build([slot("a", ready, a)]);

    expect(first).toHaveLength(1);
    expect(second).toBe(first);
  });

  it("returns a new array when a host connection is replaced", () => {
    const build = createStableTransports();
    const first = build([slot("a", ready, connection())]);
    const second = build([slot("a", ready, connection())]);

    expect(second).not.toBe(first);
  });

  it("returns a new array when a host stops being usable and when it returns", () => {
    const build = createStableTransports();
    const a = connection();
    const first = build([slot("a", ready, a)]);
    const gone = build([slot("a", stale, a)]);
    const back = build([slot("a", ready, a)]);

    expect(gone).toHaveLength(0);
    expect(back).not.toBe(first);
  });

  it("keeps an untouched host's transport when another host changes", () => {
    const build = createStableTransports();
    const a = connection();
    const first = build([slot("a", ready, a), slot("b", ready, connection("b"))]);
    const second = build([slot("a", ready, a), slot("b", ready, connection("b"))]);

    expect(second[0]).toBe(first[0]);
    expect(second).not.toBe(first);
  });
});

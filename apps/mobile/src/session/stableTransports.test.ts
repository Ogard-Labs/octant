import { describe, expect, it, vi } from "vitest";
import type { RemoteSessionBridgeState } from "@octant/client-runtime";
import { createStableTransports, type TransportSlot } from "./stableTransports";

const ready: RemoteSessionBridgeState = { kind: "ready", hostId: "h", displayName: "Host" };
const stale: RemoteSessionBridgeState = { kind: "idle" };

function connection(hostId = "a") {
  const session = { hostId };
  return {
    session: () => session,
    renewIfSpent: async () => undefined,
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
    registration: { hostId },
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
    expect((await old?.authenticatedFetch(request))?.status).toBe(403);
    expect(live.authenticatedFetch).not.toHaveBeenCalled();
    const [current] = build([a]);
    expect((await current?.authenticatedFetch(request))?.status).toBe(200);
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

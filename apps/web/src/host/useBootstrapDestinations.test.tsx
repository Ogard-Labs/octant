import type { RemoteConnection, RemoteSessionBridge } from "@octant/client-runtime";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import { decodeHostId, type HostId } from "@octant/contracts/host";
import { decodeRepositoryBootstrapOperationId } from "@octant/contracts/repository-bootstrap";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useBootstrapDestinations } from "./useBootstrapDestinations";

const DEVBOX_HOST_ID = decodeHostId("55555555-5555-4555-8555-555555555555");
const OTHER_HOST_ID = decodeHostId("other-computer");
const closed = { open: false, pinnedHostId: undefined, rankByProject: true };
const open = { ...closed, open: true };

function makeMockBridge(
  standing: { readonly actsAsHostPerson: boolean; readonly accessLevel?: "read-only" },
  pending?: Promise<void>,
): RemoteSessionBridge {
  const session = {};
  const connection: RemoteConnection = {
    session: () => session,
    authenticatedFetch: vi.fn(async (input: { readonly path: string }) => {
      if (input.path === "/api/remote/auth/device") {
        await pending;
        return Response.json({
          deviceId: "11111111-1111-4111-8111-111111111111",
          deviceLabel: "MacBook Pro",
          origin: "https://octant.example",
          credentialGeneration: 1,
          createdAt: "2026-11-24T20:00:00.000Z",
          expiresAt: "2026-12-24T20:00:00.000Z",
          lastSeenAt: "2026-11-24T20:00:00.000Z",
          state: "active",
          ...standing,
        });
      }
      if (input.path === "/api/projects/bootstrap") {
        return Response.json({
          active: [],
          archived: [],
          availability: [],
          memory: [],
        });
      }
      return Response.json({}, { status: 404 });
    }),
  } as unknown as RemoteConnection;

  return {
    connection: () => connection,
    subscribe: () => () => undefined,
  } as unknown as RemoteSessionBridge;
}

function slot(hostId: HostId, bridge: RemoteSessionBridge): FederatedHostTransportSlot {
  return {
    hostId,
    kind: "remote",
    displayName: String(hostId),
    state: { kind: "ready", hostId: String(hostId), displayName: String(hostId) },
    bridge,
  };
}

function fixture(...initial: FederatedHostTransportSlot[]) {
  const listeners = new Set<() => void>();
  let slots = initial;
  const transports = {
    list: () => slots,
    get: (id: string) => slots.find((slot) => slot.hostId === id),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as HostFederationTransports;
  return {
    transports,
    replace: (...next: FederatedHostTransportSlot[]) => {
      slots = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    },
  };
}

describe("useBootstrapDestinations", () => {
  it("tracks connections without checking permissions or listing Projects until opened", async () => {
    const bridge = makeMockBridge({ actsAsHostPerson: true });
    const { transports, replace } = fixture();
    const { result, rerender } = renderHook(
      (options) => useBootstrapDestinations(transports, options),
      { initialProps: closed },
    );
    expect(result.current.canOpen).toBe(false);
    replace(slot(DEVBOX_HOST_ID, bridge));
    expect(result.current.canOpen).toBe(true);
    expect(bridge.connection()?.authenticatedFetch).not.toHaveBeenCalled();

    rerender(open);
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.destinations).toHaveLength(1));
    expect(bridge.connection()?.authenticatedFetch).toHaveBeenCalledTimes(1);
    expect(bridge.connection()?.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/api/remote/auth/device" }),
    );
    rerender(closed);
    expect(result.current.destinations).toEqual([]);
    rerender(open);
    await waitFor(() => expect(result.current.destinations).toHaveLength(1));
    expect(bridge.connection()?.authenticatedFetch).toHaveBeenCalledTimes(2);
    replace();
    expect(result.current.canOpen).toBe(false);
    expect(result.current.destinations).toEqual([]);
  });

  it("consults only the pinned computer and never falls back to another destination", async () => {
    const first = makeMockBridge({ actsAsHostPerson: true });
    const other = makeMockBridge({ actsAsHostPerson: true });
    const { transports, replace } = fixture(
      slot(DEVBOX_HOST_ID, first),
      slot(OTHER_HOST_ID, other),
    );
    const { result } = renderHook(() =>
      useBootstrapDestinations(transports, { ...open, pinnedHostId: DEVBOX_HOST_ID }),
    );
    await waitFor(() =>
      expect(result.current.destinations.map((d) => d.hostId)).toEqual([DEVBOX_HOST_ID]),
    );
    expect(first.connection()?.authenticatedFetch).toHaveBeenCalledTimes(1);
    replace(slot(OTHER_HOST_ID, other));
    expect(result.current.destinations).toEqual([]);
    expect(other.connection()?.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("ranks multiple computers only for a fixed Project, excluding restricted sessions", async () => {
    const first = makeMockBridge({ actsAsHostPerson: true });
    const other = makeMockBridge({ actsAsHostPerson: true });
    const restricted = makeMockBridge({ actsAsHostPerson: false });
    const { transports } = fixture(
      slot(DEVBOX_HOST_ID, first),
      slot(OTHER_HOST_ID, other),
      slot(decodeHostId("restricted-host"), restricted),
    );
    const { result, rerender } = renderHook(
      (options) => useBootstrapDestinations(transports, options),
      { initialProps: { ...open, rankByProject: false } },
    );
    await waitFor(() => expect(result.current.destinations).toHaveLength(2));
    expect(first.connection()?.authenticatedFetch).toHaveBeenCalledTimes(1);
    expect(other.connection()?.authenticatedFetch).toHaveBeenCalledTimes(1);
    rerender(closed);
    rerender(open);
    await waitFor(() => expect(result.current.destinations).toHaveLength(2));
    for (const bridge of [first, other]) {
      expect(bridge.connection()?.authenticatedFetch).toHaveBeenCalledWith(
        expect.objectContaining({ path: "/api/projects/bootstrap" }),
      );
    }
    expect(restricted.connection()?.authenticatedFetch).toHaveBeenCalledTimes(2);
  });

  it("pins both clients to the checked session even if the same bridge renews while signing", async () => {
    const bridge = makeMockBridge({ actsAsHostPerson: true });
    const { transports } = fixture(slot(DEVBOX_HOST_ID, bridge));
    const { result } = renderHook(() => useBootstrapDestinations(transports, open));
    await waitFor(() => expect(result.current.destinations).toHaveLength(1));
    const destination = result.current.destinations[0];
    const connection = bridge.connection();
    const session = connection?.session();
    if (!destination || !connection || !session) throw new Error("Missing paired computer");

    await destination.projectClient.bootstrap();
    await expect(
      destination.bootstrapClient.cloneStatus({
        operationId: decodeRepositoryBootstrapOperationId("90000000-0000-4000-8000-000000000001"),
      }),
    ).rejects.toThrow();
    const requests = vi.mocked(connection.authenticatedFetch).mock.calls.slice(1);
    expect(requests.map(([request]) => request.path)).toEqual([
      "/api/projects/bootstrap",
      "/api/projects/repository-bootstrap/clone/status",
    ]);
    for (const [request] of requests) expect(request.sessionCurrent?.()).toBe(true);
    vi.spyOn(connection, "session").mockReturnValue({ ...session });
    for (const [request] of requests) expect(request.sessionCurrent?.()).toBe(false);
    expect(destination.sessionCurrent()).toBe(false);
  });

  it("drops an old permission check when the same host reconnects read-only", async () => {
    const pending = Promise.withResolvers<void>();
    const first = makeMockBridge({ actsAsHostPerson: true }, pending.promise);
    const other = makeMockBridge({ actsAsHostPerson: true });
    const { transports, replace } = fixture(
      slot(DEVBOX_HOST_ID, first),
      slot(OTHER_HOST_ID, other),
    );
    const { result } = renderHook(() => useBootstrapDestinations(transports, open));
    const restricted = makeMockBridge({ actsAsHostPerson: true, accessLevel: "read-only" });
    replace(slot(DEVBOX_HOST_ID, restricted), slot(OTHER_HOST_ID, other));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => pending.resolve());
    expect(result.current.destinations.map((d) => d.hostId)).toEqual([OTHER_HOST_ID]);
    expect(first.connection()?.authenticatedFetch).toHaveBeenCalledOnce();
    expect(first.connection()?.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.objectContaining({ aborted: true }) }),
    );
    expect(restricted.connection()?.authenticatedFetch).toHaveBeenCalledTimes(1);
  });
});

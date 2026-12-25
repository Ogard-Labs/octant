import type { RemoteSessionBridge } from "@octant/client-runtime";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useActiveWork } from "./useActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "./useActiveWorkHosts";

const local = {
  baseUrl: "http://127.0.0.1:4100",
  fetch: vi.fn() as unknown as typeof globalThis.fetch,
  windowCapability: "cap",
};

function snapshot(
  hostId: string,
  state: FederatedHostLifecycleSnapshot["state"],
): FederatedHostLifecycleSnapshot {
  return {
    hostId,
    kind: "remote",
    displayName: hostId,
    state,
    lastReadyAt: "2026-11-25T10:00:00.000Z",
  } as unknown as FederatedHostLifecycleSnapshot;
}

function pairedComputer() {
  const session = vi.fn().mockReturnValue({});
  const authenticatedFetch = vi.fn<() => Promise<Response>>();
  const connection = { session, authenticatedFetch };
  const state = { kind: "ready", hostId: "mini", displayName: "mini" } as const;
  const bridge = {
    connection: () => connection,
    getState: () => state,
  } as unknown as RemoteSessionBridge;
  const mini = snapshot("mini", "ready");
  const transports: NonNullable<ActiveWorkHostsInput["transports"]> = {
    get: (hostId) =>
      hostId === mini.hostId
        ? {
            hostId: mini.hostId,
            kind: "remote",
            displayName: "mini",
            state,
            bridge,
          }
        : undefined,
  };
  const input: ActiveWorkHostsInput = {
    localName: "Studio",
    local,
    localRevision: 1,
    snapshots: [mini],
    transports,
    pairedRevision: 1,
    selection: { kind: "some", hostIds: new Set(["mini"]) },
  };
  return { input, session, authenticatedFetch };
}

it("lists this computer and each paired one over its own session, and gives none to one whose session is down", () => {
  const { input } = pairedComputer();
  const { result, rerender } = renderHook(() =>
    useActiveWorkHosts({
      localName: "Studio",
      local,
      localRevision: 1,
      snapshots: [
        snapshot(String(LOCAL_HOST_ID), "ready"),
        snapshot("mini", "ready"),
        snapshot("devbox", "unavailable"),
        snapshot("held", "unauthorized"),
      ],
      transports: input.transports,
      pairedRevision: 1,
    }),
  );
  expect(result.current.map((host) => [host.name, host.reach, host.client !== undefined])).toEqual([
    ["Studio", "ready", true],
    ["mini", "ready", true],
    ["devbox", "unreachable", false],
    ["held", "refused", false],
  ]);
  const before = result.current[1]?.client;
  rerender();
  expect(result.current[1]?.client).toBe(before);
});

it("lists only the computers the Environments filter selects", () => {
  const { result } = renderHook(() =>
    useActiveWorkHosts({
      localName: "Studio",
      local,
      localRevision: 1,
      snapshots: [
        snapshot(String(LOCAL_HOST_ID), "ready"),
        snapshot("mini", "ready"),
        snapshot("devbox", "unavailable"),
      ],
      transports: undefined,
      pairedRevision: 1,
      selection: { kind: "some", hostIds: new Set(["mini"]) },
    }),
  );
  expect(result.current.map((host) => host.name)).toEqual(["mini"]);
});

it("drops a disconnected session even if the same session object returns", () => {
  const { input, session } = pairedComputer();
  const original = session();
  const { result } = renderHook(() => useActiveWorkHosts(input));
  const first = result.current[0]?.client;
  expect(first).toBeDefined();
  session.mockReturnValue(undefined);
  expect(result.current[0]?.client).toBeUndefined();
  session.mockReturnValue(original);
  expect(result.current[0]?.client).not.toBe(first);
});

it("rebinds when a read renews a ready session without a transport notice", async () => {
  const { input, session, authenticatedFetch } = pairedComputer();
  const before = Promise.withResolvers<Response>();
  const after = Promise.withResolvers<Response>();
  authenticatedFetch.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise);
  const { result } = renderHook(() => useActiveWork(useActiveWorkHosts(input)).get("mini"));
  await waitFor(() => expect(authenticatedFetch).toHaveBeenCalledOnce());
  session.mockReturnValue({});
  await act(async () => {
    before.resolve(Response.json({ rows: [], truncated: true }));
  });
  expect(result.current).toEqual({ status: "loading" });
  expect(authenticatedFetch).toHaveBeenCalledTimes(2);
  await act(async () => {
    after.resolve(Response.json({ rows: [], truncated: false }));
  });
  expect(result.current).toEqual({ status: "answered", work: { rows: [], truncated: false } });
});

it("keeps an answer across reopening only for the session that answered", async () => {
  const { input, session, authenticatedFetch } = pairedComputer();
  authenticatedFetch
    .mockResolvedValueOnce(Response.json({ rows: [], truncated: true }))
    .mockReturnValue(new Promise(() => undefined));
  const mount = () => renderHook(() => useActiveWork(useActiveWorkHosts(input)).get("mini"));
  const first = mount();
  await waitFor(() => expect(first.result.current?.status).toBe("answered"));
  first.unmount();
  const again = mount();
  expect(again.result.current?.status).toBe("answered");
  await waitFor(() => expect(authenticatedFetch).toHaveBeenCalledTimes(2));
  session.mockReturnValue({});
  again.rerender();
  expect(again.result.current).toEqual({ status: "loading" });
  await waitFor(() => expect(authenticatedFetch).toHaveBeenCalledTimes(3));
  again.unmount();
  expect(mount().result.current).toEqual({ status: "loading" });
});

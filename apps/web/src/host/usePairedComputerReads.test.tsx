import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createRefreshTicks, usePairedComputerReads } from "./usePairedComputerReads";

const productRequests: string[] = [];

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  createRemoteProductFetch: () => async (input: RequestInfo | URL) => {
    const url = String(input);
    productRequests.push(url);
    // An older computer's remote listener answers 404 to any query on this path.
    return url.includes("?")
      ? Response.json({ code: "invalid", message: "No." }, { status: 404 })
      : Response.json({ requests: [], truncated: false });
  },
}));
const { createCodeClient } = vi.hoisted(() => ({
  createCodeClient: vi.fn(() => ({ navigation: async () => ({ threads: [] }) })),
}));
vi.mock("@octant/client-runtime/code-client", () => ({ createCodeClient }));
vi.mock("@octant/client-runtime/paired-computer-reads", () => ({
  pairedComputerReadItems: () => [],
}));

afterEach(() => {
  vi.useRealTimers();
  createCodeClient.mockClear();
  productRequests.length = 0;
});

it("reuses navigation until reconnect and remembers an older computer's refusal of workflow questions", async () => {
  vi.useFakeTimers();
  let session = {};
  const slot = {
    hostId: "00000000-0000-4000-8000-000000000a01",
    kind: "remote",
    displayName: "Older",
    state: { kind: "ready" },
    bridge: {},
    connection: { session: () => session },
  };
  const transports = {
    fanOut: async (execute: (slot: unknown) => Promise<unknown>) => [
      { hostId: slot.hostId, status: "fulfilled", value: await execute(slot) },
    ],
  } as unknown as HostFederationTransports;
  const cache = createHostReadModelCache();
  renderHook(() => usePairedComputerReads({ transports, cache }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const first = productRequests.filter((url) => url.includes("/api/pending-requests"));
  expect(first).toHaveLength(2);
  productRequests.length = 0;
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(productRequests.filter((url) => url.includes("/api/pending-requests"))).toHaveLength(1);
  expect(createCodeClient).toHaveBeenCalledTimes(1);
  session = {};
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(createCodeClient).toHaveBeenCalledTimes(2);
});

it("says when each refresh starts, even while a slow computer still holds the last one", async () => {
  vi.useFakeTimers();
  const transports = {
    fanOut: () => new Promise(() => undefined),
  } as unknown as HostFederationTransports;
  const ticks = createRefreshTicks();
  const heard = vi.fn();
  const stop = ticks.subscribe(heard);
  renderHook(() =>
    usePairedComputerReads({
      transports,
      cache: createHostReadModelCache(),
      onRefreshStarted: ticks.tick,
    }),
  );
  expect(ticks.read()).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(ticks.read()).toBe(3);
  expect(heard).toHaveBeenCalledTimes(3);
  stop();
});

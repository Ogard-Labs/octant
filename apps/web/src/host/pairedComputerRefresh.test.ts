import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PairedComputerRefreshOwner } from "./pairedComputerRefresh";

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function emptyTransports(): {
  readonly transports: HostFederationTransports;
  readonly listeners: Set<() => void>;
} {
  const listeners = new Set<() => void>();
  const transports = {
    list: () => [],
    get: () => undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as HostFederationTransports;
  return { transports, listeners };
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("PairedComputerRefreshOwner deadline scheduling", () => {
  it("fires staggered subscribers at their exact deadlines without drifting onto another subscriber's cadence", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T10:00:00.000Z"));
    const origin = Date.now();
    const { transports } = emptyTransports();
    const owner = new PairedComputerRefreshOwner(transports);

    const sidebarTicks: number[] = [];
    const todosTicks: number[] = [];

    // Mount Sidebar at t=0s (15s cadence).
    const sidebar = owner.subscribe(
      {
        intervalMs: 15_000,
        order: 0,
        sync: ({ tick }) => {
          if (tick) sidebarTicks.push(Date.now() - origin);
        },
      },
      { initialTick: true },
    );
    expect(sidebarTicks).toEqual([0]);
    expect(vi.getTimerCount()).toBe(1);

    // Mount To-dos at t=1s (30s cadence) -> first scheduled tick must be at t=31s.
    await vi.advanceTimersByTimeAsync(1_000);
    const todos = owner.subscribe(
      {
        intervalMs: 30_000,
        order: 1,
        sync: ({ tick }) => {
          if (tick) todosTicks.push(Date.now() - origin);
        },
      },
      { initialTick: false },
    );
    expect(todosTicks).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);

    // Advance to t=30s: Sidebar fires at 15s and 30s; To-dos has not fired yet.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(sidebarTicks).toEqual([0, 15_000, 30_000]);
    expect(todosTicks).toEqual([]);

    // Advance 1s to t=31s: To-dos fires at exact t=31s (not slipped to 45s).
    await vi.advanceTimersByTimeAsync(1_000);
    expect(todosTicks).toEqual([31_000]);
    expect(sidebarTicks).toEqual([0, 15_000, 30_000]);
    expect(vi.getTimerCount()).toBe(1);

    // Advance to t=61s: Sidebar fires at 45s and 60s; To-dos fires at exact t=61s.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sidebarTicks).toEqual([0, 15_000, 30_000, 45_000, 60_000]);
    expect(todosTicks).toEqual([31_000, 61_000]);

    sidebar.unsubscribe();
    todos.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves a remaining subscriber's exact next deadline when an earlier subscriber unmounts right before it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T10:00:00.000Z"));
    const origin = Date.now();
    const { transports } = emptyTransports();
    const owner = new PairedComputerRefreshOwner(transports);

    const sidebarTicks: number[] = [];
    const todosTicks: number[] = [];

    const sidebar = owner.subscribe(
      {
        intervalMs: 15_000,
        order: 0,
        sync: ({ tick }) => {
          if (tick) sidebarTicks.push(Date.now() - origin);
        },
      },
      { initialTick: true },
    );

    await vi.advanceTimersByTimeAsync(1_000);
    const todos = owner.subscribe(
      {
        intervalMs: 30_000,
        order: 1,
        sync: ({ tick }) => {
          if (tick) todosTicks.push(Date.now() - origin);
        },
      },
      { initialTick: false },
    );

    // Remove Sidebar at t=29s, 2 seconds before To-dos' t=31s deadline.
    await vi.advanceTimersByTimeAsync(28_000);
    expect(sidebarTicks).toEqual([0, 15_000]);
    expect(todosTicks).toEqual([]);
    sidebar.unsubscribe();
    expect(vi.getTimerCount()).toBe(1);

    // Advance 1.999s (to t=30.999s): not yet due.
    await vi.advanceTimersByTimeAsync(1_999);
    expect(todosTicks).toEqual([]);

    // Advance 1ms (to t=31s): fires on its exact deadline without drifting.
    await vi.advanceTimersByTimeAsync(1);
    expect(todosTicks).toEqual([31_000]);
    expect(sidebarTicks).toEqual([0, 15_000]);

    // Subsequent To-dos deadline stays on its 30s cadence (t=61s).
    await vi.advanceTimersByTimeAsync(30_000);
    expect(todosTicks).toEqual([31_000, 61_000]);

    todos.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("suspends timers while hidden, catches up in order on visibility restore, and reschedules after online recovery", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T10:00:00.000Z"));
    const origin = Date.now();
    const { transports, listeners } = emptyTransports();
    const owner = new PairedComputerRefreshOwner(transports);

    const events: string[] = [];
    const sidebar = owner.subscribe(
      {
        intervalMs: 15_000,
        order: 0,
        sync: ({ tick }) => {
          if (tick) events.push(`sidebar@${Date.now() - origin}`);
        },
      },
      { initialTick: true },
    );
    const todos = owner.subscribe(
      {
        intervalMs: 30_000,
        order: 1,
        sync: ({ tick }) => {
          if (tick) events.push(`todos@${Date.now() - origin}`);
        },
      },
      { initialTick: false },
    );
    expect(events).toEqual(["sidebar@0"]);
    expect(listeners.size).toBe(1);

    // Online event at t=5s refreshes both immediately in order and reschedules to t=20s / t=35s.
    await vi.advanceTimersByTimeAsync(5_000);
    window.dispatchEvent(new Event("online"));
    expect(events).toEqual(["sidebar@0", "sidebar@5000", "todos@5000"]);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(events).toEqual(["sidebar@0", "sidebar@5000", "todos@5000", "sidebar@20000"]);

    // Hide at t=22s: zero active timers and online while hidden does nothing.
    await vi.advanceTimersByTimeAsync(2_000);
    setVisibility("hidden");
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events).toEqual(["sidebar@0", "sidebar@5000", "todos@5000", "sidebar@20000"]);

    // Restore visibility at t=82s: catches up both in order and reschedules next deadlines (+15s, +30s).
    setVisibility("visible");
    expect(vi.getTimerCount()).toBe(1);
    expect(events).toEqual([
      "sidebar@0",
      "sidebar@5000",
      "todos@5000",
      "sidebar@20000",
      "sidebar@82000",
      "todos@82000",
    ]);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(events).toContain("sidebar@97000");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(events).toContain("sidebar@112000");
    expect(events).toContain("todos@112000");

    sidebar.unsubscribe();
    todos.unsubscribe();
    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

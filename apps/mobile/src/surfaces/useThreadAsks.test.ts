import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppActivity } from "../runtime/pollWhileActive";
import { SharedThreadAsks } from "./useThreadAsks";
import type { ThreadPendingRequestsSnapshot } from "./threadPendingRequests";

vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: vi.fn() },
}));

const empty: ThreadPendingRequestsSnapshot = { requests: [], incomplete: false };

function activity(): AppActivity & { readonly wake: (active: boolean) => void } {
  const listeners = new Set<(active: boolean) => void>();
  return {
    isActive: () => true,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    wake: (active) => {
      for (const listener of listeners) listener(active);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a thread's asks", () => {
  it("are read from the host once per cadence however many cards watch them", async () => {
    const read = vi.fn(async () => empty);
    const asks = new SharedThreadAsks({ read, intervalMs: 2_000, activity: activity() });
    const stops = [asks.subscribe(() => undefined), asks.subscribe(() => undefined)];
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(read).toHaveBeenCalledTimes(4);
    for (const stop of stops) stop();
  });

  it("show an approval raised on the host within one cadence", async () => {
    const approval = { kind: "approval", mode: "code" } as never;
    let waiting: ThreadPendingRequestsSnapshot = empty;
    const asks = new SharedThreadAsks({
      read: async () => waiting,
      intervalMs: 2_000,
      activity: activity(),
    });
    const heard = vi.fn();
    const stop = asks.subscribe(heard);
    await vi.advanceTimersByTimeAsync(0);
    expect(asks.snapshot().value?.requests).toEqual([]);
    waiting = { requests: [approval], incomplete: false };
    await vi.advanceTimersByTimeAsync(2_000);
    expect(asks.snapshot().value?.requests).toHaveLength(1);
    expect(heard).toHaveBeenCalled();
    stop();
  });

  it("stop being read once the last card leaves, and keep the last answer while a read fails", async () => {
    let failing = false;
    const read = vi.fn(async () => {
      if (failing) throw new Error("offline");
      return { requests: [], incomplete: true } satisfies ThreadPendingRequestsSnapshot;
    });
    const asks = new SharedThreadAsks({ read, intervalMs: 2_000, activity: activity() });
    const stop = asks.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    failing = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(asks.snapshot().value).toEqual({ requests: [], incomplete: true });
    expect(asks.snapshot().error).toBeInstanceOf(Error);
    stop();
    const reads = read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(reads);
  });
});

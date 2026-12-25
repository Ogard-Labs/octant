import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askFollow, HostNoticeBoard } from "../runtime/hostNotices";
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

  it("wait for the computer's stream while it is open, and are read every cadence again once it drops", async () => {
    const board = new HostNoticeBoard();
    board.opened("studio", true);
    let answer: (() => void) | undefined;
    const read = vi.fn(async () => {
      if (answer !== undefined) await new Promise<void>((resolve) => (answer = resolve));
      return empty;
    });
    const asks = new SharedThreadAsks({
      read,
      intervalMs: 2_000,
      activity: activity(),
      follow: askFollow(board, "studio", { mode: "code" }),
    });
    const stop = asks.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(read).toHaveBeenCalledTimes(1);

    // A busy turn moves its thread many times a second.
    answer = () => undefined;
    for (let step = 0; step < 50; step += 1) {
      board.told("studio", { asks: false, modes: new Set(["code"]) });
    }
    await vi.advanceTimersByTimeAsync(3_000);
    expect(read).toHaveBeenCalledTimes(2);
    // The notices that came while that read ran are owed one more.
    const settle = answer;
    answer = undefined;
    settle();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(read).toHaveBeenCalledTimes(3);

    board.dropped("studio");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(read).toHaveBeenCalledTimes(6);
    stop();
    board.told("studio", { asks: true, modes: "all" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it("are read once more when a reload joins a read that began before the notice", async () => {
    const board = new HostNoticeBoard();
    board.opened("studio", true);
    const question = { kind: "question", mode: "code" } as never;
    let waiting: ThreadPendingRequestsSnapshot = { requests: [question], incomplete: false };
    let inFlight: Promise<ThreadPendingRequestsSnapshot> | undefined;
    // As the shared list read does: whoever asks while one runs gets that one.
    const read = vi.fn(() => {
      const seen = waiting;
      inFlight ??= new Promise<ThreadPendingRequestsSnapshot>((resolve) => {
        setTimeout(() => {
          inFlight = undefined;
          resolve(seen);
        }, 4_000);
      });
      return inFlight;
    });
    const asks = new SharedThreadAsks({
      read,
      intervalMs: 2_000,
      activity: activity(),
      follow: askFollow(board, "studio", { mode: "code" }),
    });
    const stop = asks.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000);
    waiting = empty;
    board.told("studio", { asks: true, modes: "all" });
    void asks.reload();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(asks.snapshot().value?.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(asks.snapshot().value?.requests).toHaveLength(0);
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

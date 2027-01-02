import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalLoopScheduler } from "./goalLoopScheduler";

describe("GoalLoopScheduler", () => {
  it("takes the next round without the previous one recursing into it", async () => {
    const advance = vi.fn(async () => undefined);
    const scheduler = new GoalLoopScheduler({ advance });

    scheduler.schedule("thread-1");
    scheduler.schedule("thread-1");

    await vi.waitFor(() => expect(advance).toHaveBeenCalledOnce());
    expect(advance).toHaveBeenCalledWith("thread-1");
  });

  it("keeps circulating for a thread that pauses between rounds rather than queueing a backlog", async () => {
    const seen: string[] = [];
    let running = false;
    const advance = vi.fn(async (threadId: string) => {
      expect(running).toBe(false);
      running = true;
      seen.push(threadId);
      running = false;
    });
    const scheduler = new GoalLoopScheduler({ advance });

    scheduler.schedule("thread-1");
    await vi.waitFor(() => expect(seen).toEqual(["thread-1"]));

    scheduler.schedule("thread-1");
    await vi.waitFor(() => expect(seen).toEqual(["thread-1", "thread-1"]));
  });

  it("keeps a failed advance from killing circulation for later rounds", async () => {
    const advance = vi
      .fn<(threadId: string) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("round blew up"))
      .mockResolvedValue(undefined);
    const scheduler = new GoalLoopScheduler({ advance });

    scheduler.schedule("thread-1");
    await vi.waitFor(() => expect(advance).toHaveBeenCalledOnce());

    scheduler.schedule("thread-1");
    await vi.waitFor(() => expect(advance).toHaveBeenCalledTimes(2));
  });

  it("runs the queued round after the current round finished cleaning up", async () => {
    // A service may schedule the next round from inside its own try block,
    // before a finally clears the in-flight marker. The microtask queue
    // guarantees the cleanup runs first; this test holds that contract.
    const order: string[] = [];
    let inFlight = true;
    const advance = vi.fn(async () => {
      order.push(`advance(inFlight=${inFlight})`);
    });
    const scheduler = new GoalLoopScheduler({ advance });

    // Simulate the service calling schedule() before its finally block.
    scheduler.schedule("thread-1");
    order.push("cleanup");
    inFlight = false;

    await vi.waitFor(() => expect(advance).toHaveBeenCalledOnce());
    expect(order).toEqual(["cleanup", "advance(inFlight=false)"]);
  });

  describe("a round that is to wait", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("is taken once its wait is over, and not before", async () => {
      const advance = vi.fn(async () => undefined);
      const scheduler = new GoalLoopScheduler({ advance });

      scheduler.schedule("thread-1", 5_000);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(advance).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(advance).toHaveBeenCalledExactlyOnceWith("thread-1");
    });

    it("gives way to a newer call, so a resumed loop neither waits nor runs twice", async () => {
      const advance = vi.fn(async () => undefined);
      const scheduler = new GoalLoopScheduler({ advance });

      scheduler.schedule("thread-1", 5_000);
      scheduler.schedule("thread-1");
      await vi.advanceTimersByTimeAsync(0);
      expect(advance).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(advance).toHaveBeenCalledOnce();
    });

    it("is forgotten when its wait is dropped, and another thread's is kept", async () => {
      const advance = vi.fn(async (_threadId: string) => undefined);
      const scheduler = new GoalLoopScheduler({ advance });

      scheduler.schedule("thread-1", 5_000);
      scheduler.schedule("thread-2", 5_000);
      scheduler.dropWait("thread-1");
      await vi.advanceTimersByTimeAsync(60_000);

      expect(advance).toHaveBeenCalledExactlyOnceWith("thread-2");
    });
  });
});

import { describe, expect, it, vi } from "vitest";
import { decodeCodeThreadId, decodeWindowId } from "@octant/contracts";
import { ThreadRepositoryActivity } from "./threadRepositoryActivity";

const thread = decodeCodeThreadId("20000000-0000-4000-8000-000000000001");
const window = decodeWindowId("30000000-0000-4000-8000-000000000001");
const other = decodeWindowId("30000000-0000-4000-8000-000000000002");

describe("selected repository request lifetimes", () => {
  it("reports incomplete shutdown until the last native request has acknowledged completion", async () => {
    vi.useFakeTimers();
    const activity = new ThreadRepositoryActivity();
    const first = Promise.withResolvers<void>();
    const last = Promise.withResolvers<void>();
    try {
      const run = (completion: Promise<void>) =>
        activity.run(thread, window, new AbortController().signal, async (signal) => {
          await completion;
          return signal.aborted;
        });
      const firstRequest = run(first.promise);
      const lastRequest = run(last.promise);
      const stop = activity.stop(thread);
      first.resolve();
      expect(await firstRequest).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      await stop;
      expect(activity.stopping(thread)).toBe(true);
      last.resolve();
      expect(await lastRequest).toBe(true);
      expect(activity.stopping(thread)).toBe(false);
    } finally {
      first.resolve();
      last.resolve();
      vi.useRealTimers();
    }
  });

  it("aborts a revoked window without aborting another owner's request", async () => {
    const activity = new ThreadRepositoryActivity();
    const release = Promise.withResolvers<void>();
    const run = (id: typeof window) =>
      activity.run(thread, id, new AbortController().signal, async (signal) => {
        await release.promise;
        return signal.aborted;
      });
    const one = run(window);
    const two = run(other);
    activity.revokeWindow(window);
    release.resolve();
    expect(await Promise.all([one, two])).toEqual([true, false]);
  });
});

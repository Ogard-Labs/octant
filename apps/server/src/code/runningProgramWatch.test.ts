import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRunningProgramWatch,
  RUNNING_PROGRAM_ACTIVE_READ_MS,
  RUNNING_PROGRAM_IDLE_READ_MS,
  RUNNING_PROGRAM_WATCHED_MS,
} from "./runningProgramWatch";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("running program watch", () => {
  it("reads every watched terminal in one query, only after output or input or once an idle interval", async () => {
    const names = new Map<number, string | undefined>([
      [11, "vim"],
      [22, "node"],
      [33, "top"],
    ]);
    const read = vi.fn(async (pids: ReadonlyArray<number>) => {
      return new Map(pids.map((pid) => [pid, names.get(pid)] as const));
    });
    const watch = createRunningProgramWatch({ read, now: () => Date.now() });
    const first = watch.follow(11);
    const second = watch.follow(22);
    // A terminal no window asks about is never read.
    watch.follow(33);

    expect(first.current()).toBeUndefined();
    second.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenCalledExactlyOnceWith([11, 22]);
    expect(first.current()).toBe("vim");
    expect(second.current()).toBe("node");

    // Quiet terminals asked about every second are not read again each second.
    for (let second = 0; second < 10; second += 1) {
      first.current();
      await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    }
    expect(read).toHaveBeenCalledOnce();

    // Output in one of them reads that one alone, on the next tick.
    names.set(11, undefined);
    first.stirred();
    first.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenLastCalledWith([11]);
    expect(first.current()).toBeUndefined();

    // After the idle interval every watched one is read again, still in one query.
    const before = read.mock.calls.length;
    for (let elapsed = 0; elapsed < RUNNING_PROGRAM_IDLE_READ_MS;) {
      first.current();
      second.current();
      await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
      elapsed += RUNNING_PROGRAM_ACTIVE_READ_MS;
    }
    expect(read.mock.calls.slice(before)).toEqual([[[11, 22]]]);
  });

  it("stops reading once no window asks", async () => {
    const read = vi.fn(
      async (pids: ReadonlyArray<number>) => new Map(pids.map((pid) => [pid, "make"] as const)),
    );
    const watch = createRunningProgramWatch({ read, now: () => Date.now() });
    const shell = watch.follow(44);
    shell.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_WATCHED_MS);
    shell.stirred();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_IDLE_READ_MS);
    expect(read).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    shell.stop();
  });
});

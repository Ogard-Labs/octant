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

  it("keeps the last name it read when a later read fails", async () => {
    let fails = false;
    const read = vi.fn(async (pids: ReadonlyArray<number>) => {
      if (fails) throw new Error("ps did not answer");
      return new Map(pids.map((pid) => [pid, "vim"] as const));
    });
    const watch = createRunningProgramWatch({ read, now: () => Date.now() });
    const shell = watch.follow(55);
    shell.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(shell.current()).toBe("vim");

    fails = true;
    shell.stirred();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenCalledTimes(2);
    expect(shell.current()).toBe("vim");
    shell.stop();
  });

  it("reads a shell again on the next tick when the read before a close failed", async () => {
    let name = "vim";
    let fails = false;
    const read = vi.fn(async (pids: ReadonlyArray<number>) => {
      if (fails) throw new Error("ps did not answer");
      return new Map(pids.map((pid) => [pid, name] as const));
    });
    const watch = createRunningProgramWatch({ read, now: () => Date.now() });
    const shell = watch.follow(88);
    shell.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_WATCHED_MS);

    fails = true;
    name = "make";
    await expect(shell.settled(400)).resolves.toBe("vim");
    expect(read).toHaveBeenCalledTimes(2);
    // Well inside the idle interval: only the failed read brings it back.
    fails = false;
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenCalledTimes(3);
    expect(shell.current()).toBe("make");
    shell.stop();
  });

  it("reads a shell no window read lately once before answering, within the time it is given", async () => {
    let answer: (names: ReadonlyMap<number, string | undefined>) => void = () => {};
    const read = vi.fn(
      (_pids: ReadonlyArray<number>) =>
        new Promise<ReadonlyMap<number, string | undefined>>((resolve) => {
          answer = resolve;
        }),
    );
    const watch = createRunningProgramWatch({ read, now: () => Date.now() });
    const shell = watch.follow(66);

    const fresh = shell.settled(400);
    expect(read).toHaveBeenCalledExactlyOnceWith([66]);
    answer(new Map([[66, "make"]]));
    await expect(fresh).resolves.toBe("make");

    // A shell a window reads now is answered from that read, without another.
    await expect(shell.settled(400)).resolves.toBe("make");
    expect(read).toHaveBeenCalledOnce();

    // Once no window read it within the active interval, it is read again;
    // a read that does not answer in time leaves the last name standing.
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_WATCHED_MS);
    const before = read.mock.calls.length;
    const late = shell.settled(400);
    expect(read).toHaveBeenCalledTimes(before + 1);
    await vi.advanceTimersByTimeAsync(400);
    await expect(late).resolves.toBe("make");
    shell.stop();
  });

  it("reads watched shells at the active interval it is given", async () => {
    const read = vi.fn(
      async (pids: ReadonlyArray<number>) => new Map(pids.map((pid) => [pid, "node"] as const)),
    );
    const watch = createRunningProgramWatch({ read, now: () => Date.now(), activeReadMs: 5_000 });
    const shell = watch.follow(77);
    shell.current();
    await vi.advanceTimersByTimeAsync(RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).not.toHaveBeenCalled();
    shell.current();
    await vi.advanceTimersByTimeAsync(5_000 - RUNNING_PROGRAM_ACTIVE_READ_MS);
    expect(read).toHaveBeenCalledOnce();
    shell.stop();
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

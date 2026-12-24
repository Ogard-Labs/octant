import { afterEach, expect, it, vi } from "vitest";
import { createQuietReads } from "./quietReads";
import { SILENT_THREAD_READ_MS } from "./silence";

afterEach(() => {
  vi.useRealTimers();
});

function reads() {
  const started: Array<{
    readonly transcriptOnly: boolean | undefined;
    readonly end: (outcome: string) => void;
    readonly fail: () => void;
  }> = [];
  const quiet = createQuietReads<string>(
    ({ transcriptOnly }) =>
      new Promise((resolve, reject) => {
        started.push({ transcriptOnly, end: resolve, fail: () => reject(new Error("offline")) });
      }),
    "overdue",
  );
  return { started, quiet };
}

it("runs one read at a time and one more for everything asked meanwhile", async () => {
  const { started, quiet } = reads();
  const first = quiet.ask({ transcriptOnly: true });
  const second = quiet.ask({ transcriptOnly: true });
  // One of the asks also wants the thread's record, so the shared read brings it.
  const third = quiet.ask({});
  const fourth = quiet.ask({ transcriptOnly: true });
  expect(started).toHaveLength(1);

  started[0]?.end("first");
  await expect(first).resolves.toBe("first");
  expect(started).toHaveLength(2);
  expect(started[1]?.transcriptOnly).toBe(false);

  started[1]?.end("rerun");
  await expect(Promise.all([second, third, fourth])).resolves.toEqual(["rerun", "rerun", "rerun"]);
  expect(started).toHaveLength(2);

  void quiet.ask({ transcriptOnly: true });
  expect(started).toHaveLength(3);
});

it("still runs the waiting read after a failed one, and drops it when cancelled", async () => {
  const { started, quiet } = reads();
  const failed = quiet.ask({});
  const after = quiet.ask({});
  started[0]?.fail();
  await expect(failed).rejects.toThrow("offline");
  expect(started).toHaveLength(2);

  const dropped = quiet.ask({});
  quiet.cancel();
  await expect(dropped).resolves.toBeUndefined();
  started[1]?.end("after");
  await expect(after).resolves.toBe("after");
  expect(started).toHaveLength(2);
});

it("lets the next read start past one that never answers", async () => {
  vi.useFakeTimers();
  const { started, quiet } = reads();
  const dead = quiet.ask({ transcriptOnly: true });
  const waiting = quiet.ask({});
  await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
  expect(started).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(dead).resolves.toBe("overdue");
  expect(started).toHaveLength(2);

  // The dead one ending now does not make room for a third beside the second.
  started[0]?.end("late");
  await vi.advanceTimersByTimeAsync(0);
  void quiet.ask({});
  expect(started).toHaveLength(2);
  started[1]?.end("second");
  await expect(waiting).resolves.toBe("second");
});

import { describe, expect, it, vi } from "vitest";
import { ConcurrencyConflict } from "./persistence/journalErrors";
import {
  CompletedThreadArchiveSweep,
  type CompletedThreadArchiveOutcome,
  type CompletedThreadArchiveSource,
} from "./completedThreadArchiveSweep";

const now = "2026-09-08T10:00:00.000Z";
const nowMs = Date.parse(now);

const oldEnough = {
  id: "code-old",
  lifecycle: "active" as const,
  completedAt: "2026-09-01T09:00:00.000Z",
};
const fresh = {
  id: "code-fresh",
  lifecycle: "active" as const,
  completedAt: "2026-09-07T09:00:00.000Z",
};
const inPlay = { id: "code-in-play", lifecycle: "active" as const };
const chatOldEnough = {
  id: "chat-old",
  lifecycle: "active" as const,
  completedAt: "2026-08-20T09:00:00.000Z",
};

function fixture(options: {
  readonly afterDays?: number | null;
  readonly intervalMs?: number;
  readonly sources?: ReadonlyArray<CompletedThreadArchiveSource>;
}) {
  const clock = { nowMs };
  const archive = vi.fn((): CompletedThreadArchiveOutcome => ({ status: "archived" }));
  const sweep = new CompletedThreadArchiveSweep({
    sources: options.sources ?? [
      { mode: "code", threads: () => [oldEnough, fresh, inPlay], archive },
      { mode: "chat", threads: () => [chatOldEnough], archive },
    ],
    archiveAfterDays: () => (options.afterDays === undefined ? 7 : options.afterDays),
    clock: () => clock.nowMs,
    ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
  });
  return { sweep, archive, clock };
}

describe("completed thread archive sweep", () => {
  it.each(["work", "code"] as const)(
    "keeps a quiet %s thread for a weekly routine beyond the one-day archive window",
    async (mode) => {
      const archive = vi.fn((): CompletedThreadArchiveOutcome => ({ status: "archived" }));
      const sameThread = vi.fn(() => true);
      const quiet = { ...fresh, settledBy: "quiet-automation" as const };
      const person = { ...fresh, id: "person", settledBy: "person" as const };
      const sweep = new CompletedThreadArchiveSweep({
        sources: [{ mode, threads: () => [quiet, person], archive }],
        clock: () => nowMs,
        archiveAfterDays: () => 1,
        hasSameThreadRoutine: sameThread,
      });
      expect((await sweep.pass()).archived).toEqual([{ mode, threadId: person.id }]);
      expect(sameThread).toHaveBeenCalledExactlyOnceWith(mode, quiet.id);
      expect(archive).toHaveBeenCalledExactlyOnceWith(person.id, { afterDays: 1, now });
      sameThread.mockReturnValue(false);
      expect((await sweep.pass()).archived).toContainEqual({ mode, threadId: quiet.id });
    },
  );

  it("archives only completed threads whose completion is older than the window, in every mode", async () => {
    const { sweep, archive } = fixture({});
    expect(await sweep.pass()).toEqual({
      archived: [
        { mode: "code", threadId: oldEnough.id },
        { mode: "chat", threadId: chatOldEnough.id },
      ],
      skipped: [],
    });
    expect(archive).toHaveBeenCalledTimes(2);
    expect(archive).toHaveBeenCalledWith(oldEnough.id, { afterDays: 7, now });
    expect(archive).toHaveBeenCalledWith(chatOldEnough.id, { afterDays: 7, now });
  });

  it("does nothing when the person turned the timer off", async () => {
    const { sweep, archive } = fixture({ afterDays: null });
    expect(await sweep.pass()).toEqual({ archived: [], skipped: [] });
    expect(archive).not.toHaveBeenCalled();
  });

  it("reports a thread the host declined to archive as skipped rather than archived", async () => {
    const { sweep, archive } = fixture({});
    archive.mockReturnValueOnce({ status: "skipped", reason: "not-due" });
    expect(await sweep.pass()).toEqual({
      archived: [{ mode: "chat", threadId: chatOldEnough.id }],
      skipped: [{ mode: "code", threadId: oldEnough.id, reason: "not-due" }],
    });
  });

  it("keeps the pass going when one thread changed under it or its service failed", async () => {
    const { sweep, archive } = fixture({});
    archive.mockImplementationOnce(() => {
      throw new ConcurrencyConflict({
        aggregateType: "code-thread",
        aggregateId: oldEnough.id,
        expectedVersion: 1,
        actualVersion: 2,
      });
    });
    expect(await sweep.pass()).toEqual({
      archived: [{ mode: "chat", threadId: chatOldEnough.id }],
      skipped: [{ mode: "code", threadId: oldEnough.id, reason: "changed" }],
    });
    archive.mockImplementationOnce(() => {
      throw new Error("store busy");
    });
    expect((await sweep.pass()).skipped).toEqual([
      { mode: "code", threadId: oldEnough.id, reason: "failed" },
    ]);
  });

  it("runs a pass on start, again each interval, and never after stop", async () => {
    vi.useFakeTimers();
    try {
      const { sweep, archive, clock } = fixture({ intervalMs: 1_000 });
      sweep.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(archive).toHaveBeenCalledTimes(2);
      clock.nowMs += 1_000;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(archive).toHaveBeenCalledTimes(4);
      sweep.stop();
      clock.nowMs += 5_000;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(archive).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives a pass that throws and tries again on the next interval", async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      const archive = vi.fn(
        (): CompletedThreadArchiveOutcome => ({
          status: "skipped",
          reason: "not-due",
        }),
      );
      const sweep = new CompletedThreadArchiveSweep({
        sources: [
          {
            mode: "code",
            threads: () => {
              reads += 1;
              if (reads === 1) throw new Error("store busy");
              return [oldEnough];
            },
            archive,
          },
        ],
        archiveAfterDays: () => 7,
        clock: () => nowMs,
        intervalMs: 1_000,
      });
      sweep.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(archive).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(archive).toHaveBeenCalledTimes(1);
      sweep.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets other host work run between batches of a large sweep", async () => {
    const threads = Array.from({ length: 1_000 }, (_, index) => ({
      ...oldEnough,
      id: `code-old-${index}`,
    }));
    let archivedBeforeInterleavedTask: number | undefined;
    const archive = vi.fn((): CompletedThreadArchiveOutcome => ({ status: "archived" }));
    const sweep = new CompletedThreadArchiveSweep({
      sources: [{ mode: "code", threads: () => threads, archive }],
      archiveAfterDays: () => 7,
      clock: () => nowMs,
      batchSize: 100,
    });
    // Stands in for a Stop or an approval answer that arrives mid-sweep.
    setImmediate(() => {
      archivedBeforeInterleavedTask = archive.mock.calls.length;
    });

    const summary = await sweep.pass();

    expect(summary.archived).toHaveLength(1_000);
    expect(archivedBeforeInterleavedTask).toBeDefined();
    expect(archivedBeforeInterleavedTask).toBeLessThanOrEqual(100);
  });
});

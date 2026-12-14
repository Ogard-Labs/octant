import { describe, expect, it, vi } from "vitest";
import {
  InactiveThreadSettleSweep,
  type InactiveSettleCandidate,
  type InactiveSettleInput,
  type InactiveSettleOutcome,
  type InactiveThreadSettleSource,
} from "./inactiveThreadSettleSweep";

const now = "2026-09-20T10:00:00.000Z";
const nowMs = Date.parse(now);
const longAgo = "2026-09-01T10:00:00.000Z";

const quiet = (
  id: string,
  extra: Partial<InactiveSettleCandidate> = {},
): InactiveSettleCandidate => ({
  id,
  lifecycle: "active",
  createdAt: "2026-08-01T10:00:00.000Z",
  ...extra,
});

function fixture(options: {
  readonly afterDays?: number | null;
  readonly threads?: ReadonlyArray<InactiveSettleCandidate>;
  readonly activity?: Readonly<Record<string, string>>;
  readonly held?: ReadonlyArray<string>;
  readonly batchSize?: number;
}) {
  const settle = vi.fn((): InactiveSettleOutcome => ({ status: "settled" }));
  const lastActivity = vi.fn(() => new Map(Object.entries(options.activity ?? {})));
  const source: InactiveThreadSettleSource = {
    mode: "work",
    threads: () => options.threads ?? [],
    lastActivity,
    lastActivityOf: (threadId) => options.activity?.[threadId],
    held: (threadId) => options.held?.includes(threadId) === true,
    settle,
  };
  const sweep = new InactiveThreadSettleSweep({
    sources: [source],
    afterDays: () => (options.afterDays === undefined ? 7 : options.afterDays),
    clock: () => nowMs,
    ...(options.batchSize === undefined ? {} : { batchSize: options.batchSize }),
  });
  return { sweep, settle, lastActivity };
}

describe("inactive thread settle sweep", () => {
  it("settles a thread with no turn or message for longer than the window, and leaves a recent one", async () => {
    const { sweep, settle } = fixture({
      threads: [quiet("quiet"), quiet("recent")],
      activity: { quiet: longAgo, recent: "2026-09-19T10:00:00.000Z" },
    });
    expect((await sweep.pass()).settled).toEqual([{ mode: "work", threadId: "quiet" }]);
    expect(settle).toHaveBeenCalledExactlyOnceWith(
      "quiet",
      expect.objectContaining({ afterDays: 7, now }),
    );
  });

  it("lets the service see a turn that arrived after the pass read the mode's activity", async () => {
    const recent = "2026-09-20T09:00:00.000Z";
    const activity = new Map([
      ["first", longAgo],
      ["second", longAgo],
    ]);
    const seen: Array<string> = [];
    const settle = vi.fn((threadId: string, input: InactiveSettleInput): InactiveSettleOutcome => {
      seen.push(input.readLastActivityAt());
      // While the first thread settles, the second one runs a turn.
      if (threadId === "first") activity.set("second", recent);
      return { status: "settled" };
    });
    const sweep = new InactiveThreadSettleSweep({
      sources: [
        {
          mode: "chat",
          threads: () => [quiet("first"), quiet("second")],
          lastActivity: () => new Map(activity),
          lastActivityOf: (threadId) => activity.get(threadId),
          settle,
        },
      ],
      afterDays: () => 7,
      clock: () => nowMs,
    });
    await sweep.pass();
    expect(seen).toEqual([longAgo, recent]);
  });

  it("counts a thread that never ran from the day it was created", async () => {
    const { sweep } = fixture({ threads: [quiet("unused")] });
    expect((await sweep.pass()).settled).toEqual([{ mode: "work", threadId: "unused" }]);
  });

  it("leaves a thread that is running, queued, snoozed, pinned, set to Never, settled or a coordinator, however quiet", async () => {
    const { sweep, settle } = fixture({
      threads: [
        quiet("snoozed", { snooze: { until: "2026-10-01T00:00:00.000Z", at: longAgo } }),
        quiet("pinned", { pinned: true }),
        quiet("never", { autoSettle: "never" }),
        quiet("settled", { completedAt: longAgo }),
        quiet("coordinator", { coordinator: true }),
        quiet("archived", { lifecycle: "archived" }),
        quiet("queued"),
      ],
      held: ["queued"],
    });
    expect((await sweep.pass()).settled).toEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("starts the window again from the person's Un-settle", async () => {
    const { sweep } = fixture({
      threads: [
        quiet("returned", { unsettledAt: "2026-09-19T10:00:00.000Z" }),
        quiet("returned-long-ago", { unsettledAt: "2026-09-02T10:00:00.000Z" }),
      ],
      activity: { returned: longAgo, "returned-long-ago": longAgo },
    });
    expect((await sweep.pass()).settled).toEqual([{ mode: "work", threadId: "returned-long-ago" }]);
  });

  it("reads and settles nothing while the rule is off", async () => {
    const { sweep, settle, lastActivity } = fixture({
      afterDays: null,
      threads: [quiet("quiet")],
      activity: { quiet: longAgo },
    });
    expect((await sweep.pass()).settled).toEqual([]);
    expect(lastActivity).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("reads activity once for the whole mode however many threads are quiet", async () => {
    const threads = Array.from({ length: 500 }, (_, index) => quiet(`thread-${index}`));
    const { sweep, lastActivity } = fixture({ threads });
    await sweep.pass();
    expect(lastActivity).toHaveBeenCalledTimes(1);
  });

  it("catches up on the first pass after a restart, settling every thread whose window passed while the host was off", async () => {
    const threads = [quiet("a"), quiet("b")];
    const { sweep } = fixture({ threads, activity: { a: longAgo, b: longAgo } });
    expect((await sweep.pass()).settled).toHaveLength(2);
  });

  it("lets other host work run between batches, so a Stop sent during a large pass is answered", async () => {
    const threads = Array.from({ length: 1_000 }, (_, index) => quiet(`thread-${index}`));
    const { sweep, settle } = fixture({ threads, batchSize: 100 });
    let settledBeforeStop: number | undefined;
    setImmediate(() => {
      settledBeforeStop = settle.mock.calls.length;
    });
    const summary = await sweep.pass();
    expect(summary.settled).toHaveLength(1_000);
    expect(settledBeforeStop).toBeDefined();
    expect(settledBeforeStop).toBeLessThanOrEqual(100);
  });

  it("keeps going when the service holds one thread or one settle fails", async () => {
    const settle = vi
      .fn()
      .mockReturnValueOnce({ status: "skipped", reason: "busy" })
      .mockImplementationOnce(() => {
        throw new Error("boom");
      })
      .mockReturnValue({ status: "settled" });
    const sweep = new InactiveThreadSettleSweep({
      sources: [
        {
          mode: "code",
          threads: () => [quiet("busy"), quiet("fails"), quiet("fine")],
          lastActivity: () => new Map(),
          lastActivityOf: () => undefined,
          settle,
        },
      ],
      afterDays: () => 7,
      clock: () => nowMs,
    });
    const summary = await sweep.pass();
    expect(summary.settled).toEqual([{ mode: "code", threadId: "fine" }]);
    expect(summary.skipped.map((entry) => entry.reason)).toEqual(["busy", "failed"]);
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  decodeThreadWithCheckout,
  decodeProject,
  decodeThreadWakeupChanged,
  decodeThreadWakeupList,
  decodeWindowId,
  THREAD_WAKEUP_AGGREGATE,
  THREAD_WAKEUP_CHANGED,
  THREAD_WAKEUP_TURN_HEADING,
} from "@octant/contracts";
import { PullRequestLinkService } from "../checkout/pullRequestLinkService";
import { createPullRequestExtendedPort } from "../checkout/pullRequestExtendedService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { scheduleMergeOnHost } from "./pullRequestMergeTool";
import {
  createThreadPullRequestMergeObserver,
  type ObserveGitlabMerge,
} from "./threadPullRequestMerge";
import { HOST_DRAINING_REFUSAL } from "../hostDrain";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { settleOctantInFlightWork } from "../persistence/octantImportSettle";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { wakeupTurnOutcome } from "../folder/folderTurnService";
import {
  ThreadWakeupService,
  threadWakeupSender,
  type ThreadWakeupLimits,
  type ThreadWakeupModePort,
  type ThreadWakeupServiceOptions,
  type PullRequestMergeObservation,
} from "./threadWakeupService";

const START = Date.parse("2026-11-14T12:00:00.000Z");
const threadId = "83000000-0000-4000-8000-000000000001";

let directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function openJournal(clock: () => number): { journal: Journal; connection: SqliteConnection } {
  const directory = mkdtempSync(join(tmpdir(), "octant-wakeups-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => new Date(clock()).toISOString());
  const runtime = createPhase1RuntimeRegistries();
  return {
    connection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => new Date(clock()).toISOString(),
    }),
  };
}

/** A fake clock whose timers fire only when the test moves time forward. */
function fakeTime(start = START) {
  let now = start;
  const timers = new Map<number, { at: number; fire: () => void }>();
  let next = 0;
  return {
    now: () => now,
    schedule: (at: number, fire: () => void) => {
      next += 1;
      timers.set(next, { at, fire });
      return next;
    },
    unschedule: (handle: unknown) => {
      timers.delete(handle as number);
    },
    pendingTimers: () => timers.size,
    async advanceTo(at: number) {
      now = at;
      for (const [handle, timer] of timers) {
        if (timer.at > now) continue;
        timers.delete(handle);
        timer.fire();
      }
      await flush();
    },
  };
}

async function flush() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function port(overrides: Partial<ThreadWakeupModePort> = {}) {
  let turns = 0;
  const startTurn = vi.fn<ThreadWakeupModePort["startTurn"]>(async () => {
    turns += 1;
    return { status: "started", turnId: `turn-${turns}` };
  });
  return {
    threadOpen: vi.fn<ThreadWakeupModePort["threadOpen"]>(() => true),
    startTurn,
    ...overrides,
  };
}

function service(
  time: ReturnType<typeof fakeTime>,
  journal: Journal,
  code: ThreadWakeupModePort,
  hostStartedAt = new Date(time.now()),
  limits?: ThreadWakeupLimits,
  refusesNewTurns?: () => boolean,
  readPullRequest?: ThreadWakeupServiceOptions["readPullRequest"],
  accountRefusal?: ThreadWakeupServiceOptions["accountRefusal"],
) {
  return new ThreadWakeupService({
    ...(limits === undefined ? {} : { limits: () => limits }),
    ...(refusesNewTurns === undefined ? {} : { refusesNewTurns }),
    ...(accountRefusal === undefined ? {} : { accountRefusal }),
    ...(readPullRequest === undefined ? {} : { readPullRequest, bindingCurrent: () => true }),
    journal,
    clock: () => new Date(time.now()),
    uuid: () => crypto.randomUUID(),
    ports: { work: port(), code },
    hostStartedAt,
    schedule: time.schedule,
    unschedule: time.unschedule,
    busyRetryMs: 15_000,
  });
}

function journaledChanges(journal: Journal): string[] {
  return journal
    .replayAggregateType({
      aggregateType: THREAD_WAKEUP_AGGREGATE,
      afterSequence: 0,
      limit: 100,
      eventName: THREAD_WAKEUP_CHANGED,
    })
    .map((event) => (event.payload as { change: string }).change);
}

describe("thread wake-ups", () => {
  const mergeRequest = {
    mode: "code" as const,
    threadId,
    repository: "team/project",
    number: 12,
    baseBranch: "main",
    prompt: "Pull the update, rebuild and repeat the assessment.",
  };
  const target = { pullRequestId: "PR_abcd", bindingKey: "project-checkout" };
  const merged = {
    ...target,
    status: "merged" as const,
    baseBranch: "main",
    mergeCommit: "a".repeat(40),
  };

  it("keeps a named pull request waiting across restart and resumes its thread once after merge", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    let observation: PullRequestMergeObservation = { ...target, status: "open" };
    const observe = vi.fn(async () => observation);
    const code = port();
    const makeService = () =>
      service(time, journal, code, new Date(time.now()), undefined, undefined, observe);
    const before = makeService();
    before.start();
    const armed = await before.schedulePullRequestMerge(mergeRequest);
    if (armed.status !== "scheduled") throw new Error("Expected a merge watch");
    expect(armed.wakeup.humanSchedule).toContain("team/project#12");
    await time.advanceTo(START + 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    before.stop();
    observation = merged;
    const after = makeService();
    after.start();
    await time.advanceTo(START + 120_000);
    await time.advanceTo(START + 240_000);
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(code.startTurn).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining(merged.mergeCommit),
      armed.wakeup.id,
      expect.any(Function),
    );
    expect(code.startTurn).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining(mergeRequest.prompt),
      armed.wakeup.id,
      expect.any(Function),
    );
    expect(after.list("code", threadId)).toEqual([]);
  });

  it.each([true, false])(
    "finishes launching an admitted folder turn only while its binding stays current (current: %s)",
    async (stillBound) => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      const providerReady = Promise.withResolvers<void>();
      const send = vi.fn();
      let bound = true;
      const work = port({
        startTurn: async (_id, prompt, submissionId, current) => {
          // Work records acceptance before its provider is ready to receive the prompt.
          void providerReady.promise.then(() => {
            if (current?.()) send(prompt);
          });
          return wakeupTurnOutcome(Promise.resolve({ kind: "accepted" }), String(submissionId));
        },
      });
      const wakeups = new ThreadWakeupService({
        journal,
        clock: () => new Date(time.now()),
        uuid: () => crypto.randomUUID(),
        ports: { work, code: port() },
        schedule: time.schedule,
        unschedule: time.unschedule,
        readPullRequest: async () => merged,
        bindingCurrent: () => bound,
      });
      wakeups.start();
      await wakeups.schedulePullRequestMerge({ ...mergeRequest, mode: "work" });
      await flush();
      expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
      expect(send).not.toHaveBeenCalled();
      bound = stillBound;
      providerReady.resolve();
      await flush();
      expect(send).toHaveBeenCalledTimes(stillBound ? 1 : 0);
      wakeups.stop();
    },
  );

  it("stopping a watch during a forge read prevents a late merge from starting its turn", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const pending = Promise.withResolvers<PullRequestMergeObservation>();
    const observe = vi
      .fn<NonNullable<ThreadWakeupServiceOptions["readPullRequest"]>>()
      .mockResolvedValueOnce({ ...target, status: "open" })
      .mockImplementation(() => pending.promise);
    const wakeups = service(
      time,
      journal,
      code,
      new Date(time.now()),
      undefined,
      undefined,
      observe,
    );
    wakeups.start();
    const armed = await wakeups.schedulePullRequestMerge(mergeRequest);
    if (armed.status !== "scheduled") throw new Error("Expected a merge watch");
    await time.advanceTo(START + 60_000);
    expect(observe).toHaveBeenCalledTimes(2);
    wakeups.cancel(armed.wakeup.id);
    pending.resolve(merged);
    await flush();
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(time.pendingTimers()).toBe(0);
  });

  it("replays the same admitted submission when the host crashes before recording delivery", async () => {
    const time = fakeTime();
    const { journal, connection } = openJournal(time.now);
    connection.exec("CREATE TABLE admitted_watches (id TEXT PRIMARY KEY)");
    const startTurn = vi.fn<ThreadWakeupModePort["startTurn"]>(
      async (_thread, _prompt, submissionId) => {
        if (!submissionId) throw new Error("The continuation needs a stable submission id");
        connection.prepare("INSERT OR IGNORE INTO admitted_watches VALUES (?)").run(submissionId);
        return { status: "started", turnId: submissionId };
      },
    );
    const observe = vi
      .fn<NonNullable<ThreadWakeupServiceOptions["readPullRequest"]>>()
      .mockResolvedValueOnce({ ...target, status: "open" })
      .mockResolvedValue(merged);
    const makeService = () =>
      service(
        time,
        journal,
        port({ startTurn }),
        new Date(time.now()),
        undefined,
        undefined,
        observe,
      );
    const before = makeService();
    before.start();
    const armed = await before.schedulePullRequestMerge(mergeRequest);
    if (armed.status !== "scheduled") throw new Error("Expected a watch");
    const fault = vi.spyOn(journal, "append").mockImplementationOnce(() => {
      throw new Error("Delivery receipt could not commit");
    });
    try {
      await time.advanceTo(START + 60_000);
      expect(fault).toHaveBeenCalledOnce();
      expect(journaledChanges(journal)).toEqual(["scheduled"]);
      expect(time.pendingTimers()).toBe(1);
      before.stop();
      expect(time.pendingTimers()).toBe(0);
      const after = makeService();
      after.start();
      await flush();
      expect(startTurn.mock.calls.map((call) => call[2])).toEqual([
        armed.wakeup.id,
        armed.wakeup.id,
      ]);
      expect(connection.prepare("SELECT id FROM admitted_watches").all()).toEqual([
        { id: armed.wakeup.id },
      ]);
      expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
      expect(after.list("code", threadId)).toEqual([]);
      expect(time.pendingTimers()).toBe(0);
      after.stop();
    } finally {
      fault.mockRestore();
      connection.close();
    }
  });

  it("ignores a forge response to the stopped host even after the watch is rearmed on restart", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const pending = Promise.withResolvers<PullRequestMergeObservation>();
    const observe = vi
      .fn<NonNullable<ThreadWakeupServiceOptions["readPullRequest"]>>()
      .mockResolvedValueOnce({ ...target, status: "open" })
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue({ ...target, status: "open" });
    const wakeups = service(
      time,
      journal,
      code,
      new Date(time.now()),
      undefined,
      undefined,
      observe,
    );
    wakeups.start();
    await wakeups.schedulePullRequestMerge(mergeRequest);
    await time.advanceTo(START + 60_000);
    wakeups.stop();
    wakeups.start();
    await flush();
    pending.resolve(merged);
    await flush();
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(time.pendingTimers()).toBe(1);
    wakeups.stop();
    expect(time.pendingTimers()).toBe(0);
  });

  it("does not arm a watch from a tool read that outlived its host session", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const read = Promise.withResolvers<PullRequestMergeObservation>();
    const wakeups = service(
      time,
      journal,
      port(),
      new Date(time.now()),
      undefined,
      undefined,
      () => read.promise,
    );
    wakeups.start();
    const arming = wakeups.schedulePullRequestMerge(mergeRequest);
    wakeups.stop();
    wakeups.start();
    read.resolve(merged);
    expect(await arming).toMatchObject({ status: "refused" });
    expect(journaledChanges(journal)).toEqual([]);
    expect(time.pendingTimers()).toBe(0);
  });

  it("resumes an already merged assignment when a busy thread is ready using the same submission identity", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const startTurn = vi
      .fn<ThreadWakeupModePort["startTurn"]>()
      .mockResolvedValueOnce({ status: "busy" })
      .mockResolvedValue({ status: "started", turnId: "assessment" });
    const observe = vi.fn(async () => merged);
    const wakeups = service(
      time,
      journal,
      port({ startTurn }),
      new Date(time.now()),
      undefined,
      undefined,
      observe,
    );
    wakeups.start();
    const armed = await wakeups.schedulePullRequestMerge(mergeRequest);
    if (armed.status !== "scheduled") throw new Error("Expected a merge watch");
    await flush();
    await time.advanceTo(START + 15_000);
    expect(startTurn.mock.calls.map((call) => call[2])).toEqual([armed.wakeup.id, armed.wakeup.id]);
    expect(wakeups.list("code", threadId)).toEqual([]);
  });

  it.each([
    { ...target, status: "closed" as const },
    { ...merged, baseBranch: "release" },
    { ...merged, pullRequestId: "PR_replacement" },
    { ...merged, bindingKey: "changed-checkout" },
    { status: "refused" as const, reason: "Project access revoked" },
  ])(
    "ends a watch whose condition or authority no longer permits the follow-up ($status)",
    async (observation) => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      const code = port();
      const observe = vi
        .fn<NonNullable<ThreadWakeupServiceOptions["readPullRequest"]>>()
        .mockResolvedValueOnce({ ...target, status: "open" })
        .mockResolvedValue(observation);
      const wakeups = service(
        time,
        journal,
        code,
        new Date(time.now()),
        undefined,
        undefined,
        observe,
      );
      wakeups.start();
      await wakeups.schedulePullRequestMerge(mergeRequest);
      await time.advanceTo(START + 60_000);
      expect(code.startTurn).not.toHaveBeenCalled();
      expect(wakeups.list("code", threadId)).toEqual([]);
      expect(journaledChanges(journal)).toEqual(["scheduled", "ended"]);
    },
  );

  it("records a wake-up the agent asks for, shows it in its thread, and starts the thread's turn at the due time", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const wakeups = service(time, journal, code);
    wakeups.start();
    const schedule = wakeups.forSession("code", threadId);

    const scheduled = await schedule.schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 300,
      prompt: "Check whether the build finished.",
      reason: "The build takes about five minutes.",
    });
    expect(scheduled).toMatchObject({
      status: "scheduled",
      clampedDelaySeconds: 300,
      wasClamped: false,
      wakeup: { status: "pending", nextFireAt: "2026-11-14T12:05:00.000Z" },
    });
    expect(wakeups.list("code", threadId)).toEqual([
      expect.objectContaining({
        threadId,
        prompt: "Check whether the build finished.",
        status: "pending",
        nextFireAt: "2026-11-14T12:05:00.000Z",
      }),
    ]);
    expect(await schedule.list()).toHaveLength(1);

    await time.advanceTo(START + 4 * 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    await time.advanceTo(START + 5 * 60_000);
    expect(code.startTurn).toHaveBeenCalledWith(
      threadId,
      `${THREAD_WAKEUP_TURN_HEADING}\n\nCheck whether the build finished.`,
    );
    expect(wakeups.list("code", threadId)).toEqual([]);
    expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
  });

  it("says a wake-up's turn is Octant's, with the words the agent left apart from the heading", () => {
    const words = "Check whether the build finished.";
    const heading = `${THREAD_WAKEUP_TURN_HEADING}\n\n`;
    expect(threadWakeupSender(threadId, `${heading}${words}`)).toEqual({
      kind: "wake",
      threadId,
      textAt: { start: heading.length, end: heading.length + words.length },
    });
    // What the wake-up waited for comes first here, so the whole text is shown.
    expect(threadWakeupSender(threadId, `The checks passed.\n\n${heading}${words}`)).toEqual({
      kind: "wake",
      threadId,
    });
    expect(threadWakeupSender(threadId, "Octant restarted.")).toEqual({ kind: "wake" });
  });

  it("lets the person cancel a waiting wake-up so it never fires", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const wakeups = service(time, journal, code);
    wakeups.start();
    const scheduled = await wakeups.forSession("code", threadId).schedule({
      kind: "cron",
      providerToolName: "CronCreate",
      cron: "*/10 * * * *",
      recurring: true,
      prompt: "Look at the queue.",
    });
    if (scheduled.status !== "scheduled") throw new Error("Expected a scheduled wake-up");

    expect(wakeups.cancel(scheduled.wakeup.id)).toMatchObject({
      kind: "thread-wakeup-updated",
      wakeup: { status: "ended", endedReason: "cancelled-by-person" },
    });
    expect(time.pendingTimers()).toBe(0);
    await time.advanceTo(START + 60 * 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(wakeups.list("code", threadId)).toEqual([]);
  });

  it("shows a wake-up that came due while the host was down as missed and fires it only when the person runs it, once Settings turn running on return off", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const before = service(time, journal, port());
    before.start();
    await before.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 600,
      prompt: "Resume the migration.",
    });
    before.stop();

    // The host comes back an hour later.
    const later = fakeTime(START + 60 * 60_000);
    const code = port();
    const after = service(later, journal, code, new Date(later.now()), {
      waitingPerThread: 8,
      runMissedOnReturn: false,
    });
    after.start();
    await flush();
    expect(code.startTurn).not.toHaveBeenCalled();
    const [missed] = after.list("code", threadId);
    expect(missed).toMatchObject({ status: "missed", nextFireAt: "2026-11-14T12:10:00.000Z" });
    if (missed === undefined) throw new Error("Expected the missed wake-up");
    await later.advanceTo(later.now() + 24 * 60 * 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();

    await expect(after.runMissed(missed.id)).resolves.toMatchObject({
      kind: "thread-wakeup-updated",
      wakeup: { status: "ended", endedReason: "fired" },
    });
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(journaledChanges(journal)).toEqual(["scheduled", "missed", "run-requested", "fired"]);
  });

  it("runs a wake-up that came due while the host was down once on return by default", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const before = service(time, journal, port());
    before.start();
    await before.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 600,
      prompt: "Resume the migration.",
    });
    before.stop();

    const later = fakeTime(START + 60 * 60_000);
    const code = port();
    const after = service(later, journal, code, new Date(later.now()));
    after.start();
    await flush();
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(after.list("code", threadId)).toEqual([]);
    expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
  });

  it("keeps a due wake-up waiting while its thread is busy and fires it after the thread's turn", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    let busy = true;
    const code = port({
      startTurn: vi.fn(async () =>
        busy ? { status: "busy" as const } : { status: "started" as const, turnId: "turn-1" },
      ),
    });
    const wakeups = service(time, journal, code);
    wakeups.start();
    await wakeups.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 60,
      prompt: "Check again.",
    });
    await time.advanceTo(START + 60_000);
    expect(code.startTurn).toHaveBeenCalledOnce();
    busy = false;
    // Past the grace window: it came due on time, so it still fires.
    await time.advanceTo(START + 60_000 + 15_000);
    await time.advanceTo(START + 10 * 60_000);
    expect(code.startTurn).toHaveBeenCalledTimes(2);
    expect(wakeups.list("code", threadId)).toEqual([]);
  });

  it("keeps a wake-up that comes due while the host drains longer than the due-time grace, and fires it once the drain lifts", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    let draining = true;
    const code = port({
      startTurn: vi.fn(async () =>
        draining
          ? { status: "refused" as const, message: "The host is draining." }
          : { status: "started" as const, turnId: "turn-1" },
      ),
    });
    const wakeups = service(time, journal, code, new Date(time.now()), undefined, () => draining);
    wakeups.start();
    await wakeups.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 60,
      prompt: "Check again.",
    });
    // A ten-minute drain, longer than the due-time grace, retried every 15 s.
    for (let at = START + 60_000; at <= START + 11 * 60_000; at += 15_000) {
      await time.advanceTo(at);
    }
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(wakeups.list("code", threadId)).toHaveLength(1);
    draining = false;
    await time.advanceTo(START + 11 * 60_000 + 15_000);
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
  });

  it("keeps a Work wake-up a drain refused while its turn was prepared, and fires it once the drain lifts", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    let draining = true;
    const work = port({
      startTurn: vi.fn(async () =>
        wakeupTurnOutcome(
          Promise.resolve(
            draining
              ? {
                  kind: "draining",
                  failure: { category: "unavailable", message: HOST_DRAINING_REFUSAL },
                }
              : { kind: "accepted" },
          ),
          "turn-1",
        ),
      ),
    });
    // The drain began after the wake-up's own admission, so only the turn's
    // late acceptance refuses it.
    const wakeups = service(time, journal, work);
    wakeups.start();
    await wakeups.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 60,
      prompt: "Check again.",
    });
    await time.advanceTo(START + 60_000);
    expect(work.startTurn).toHaveBeenCalledOnce();
    expect(wakeups.list("code", threadId)).toHaveLength(1);
    draining = false;
    await time.advanceTo(START + 60_000 + 15_000);
    expect(work.startTurn).toHaveBeenCalledTimes(2);
    expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
  });

  describe("while Octant Harness is off on the thread's account", () => {
    const sentence = "Octant Harness is off.";

    it("keeps a due wake-up waiting, however long, and fires it once the harness is on", async () => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      let off = true;
      const code = port();
      const accountRefusal = vi.fn(() => (off ? sentence : undefined));
      const wakeups = service(
        time,
        journal,
        code,
        new Date(time.now()),
        { waitingPerThread: 8, runMissedOnReturn: false },
        undefined,
        undefined,
        accountRefusal,
      );
      wakeups.start();
      await wakeups.forSession("code", threadId).schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 60,
        prompt: "Check again.",
      });
      // Ten minutes, longer than the due-time grace.
      for (let at = START + 60_000; at <= START + 11 * 60_000; at += 15_000) {
        await time.advanceTo(at);
      }
      expect(accountRefusal).toHaveBeenCalledWith("code", threadId);
      expect(code.startTurn).not.toHaveBeenCalled();
      expect(wakeups.list("code", threadId)).toMatchObject([{ status: "pending" }]);

      off = false;
      await time.advanceTo(START + 11 * 60_000 + 15_000);
      expect(code.startTurn).toHaveBeenCalledOnce();
      expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
    });

    it("keeps a wake-up whose turn was refused because the harness went off as it started", async () => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      let off = false;
      const code = port({
        startTurn: vi
          .fn<ThreadWakeupModePort["startTurn"]>()
          .mockImplementationOnce(async () => {
            off = true;
            return { status: "refused", message: sentence };
          })
          .mockResolvedValue({ status: "started", turnId: "turn-1" }),
      });
      const wakeups = service(
        time,
        journal,
        code,
        new Date(time.now()),
        undefined,
        undefined,
        undefined,
        () => (off ? sentence : undefined),
      );
      wakeups.start();
      await wakeups.forSession("code", threadId).schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 60,
        prompt: "Check again.",
      });
      await time.advanceTo(START + 60_000);
      expect(code.startTurn).toHaveBeenCalledOnce();
      expect(wakeups.list("code", threadId)).toMatchObject([{ status: "pending" }]);

      off = false;
      await time.advanceTo(START + 60_000 + 15_000);
      expect(code.startTurn).toHaveBeenCalledTimes(2);
      expect(journaledChanges(journal)).toEqual(["scheduled", "fired"]);
    });

    it("asks nothing about a merge it waits for, then resumes the thread for one that came meanwhile", async () => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      let off = false;
      let observation: PullRequestMergeObservation = { ...target, status: "open" };
      const observe = vi.fn(async () => observation);
      const code = port();
      const wakeups = service(
        time,
        journal,
        code,
        new Date(time.now()),
        undefined,
        undefined,
        observe,
        () => (off ? sentence : undefined),
      );
      wakeups.start();
      await wakeups.schedulePullRequestMerge(mergeRequest);
      off = true;
      observation = merged;
      observe.mockClear();
      await time.advanceTo(START + 60_000);
      await time.advanceTo(START + 120_000);
      expect(observe).not.toHaveBeenCalled();
      expect(wakeups.list("code", threadId)).toHaveLength(1);

      off = false;
      await time.advanceTo(START + 180_000);
      expect(code.startTurn).toHaveBeenCalledOnce();
      expect(wakeups.list("code", threadId)).toEqual([]);
    });

    it("answers Run now with the reason and keeps the missed wake-up", async () => {
      const time = fakeTime();
      const { journal } = openJournal(time.now);
      const before = service(time, journal, port());
      before.start();
      await before.forSession("code", threadId).schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 600,
        prompt: "Resume the migration.",
      });
      before.stop();
      const later = fakeTime(START + 60 * 60_000);
      const code = port();
      const after = service(
        later,
        journal,
        code,
        new Date(later.now()),
        { waitingPerThread: 8, runMissedOnReturn: false },
        undefined,
        undefined,
        () => sentence,
      );
      after.start();
      await flush();
      const [missed] = after.list("code", threadId);
      if (missed === undefined) throw new Error("Expected the missed wake-up");

      await expect(after.runMissed(missed.id)).resolves.toEqual({
        kind: "thread-wakeup-refused",
        message: sentence,
      });
      expect(code.startTurn).not.toHaveBeenCalled();
      expect(after.list("code", threadId)).toMatchObject([{ status: "missed" }]);
      expect(journaledChanges(journal)).toEqual(["scheduled", "missed"]);
    });
  });

  it("ends a recurring wake-up that outlived its seven days while its thread was busy, without starting a turn", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    let busy = true;
    const code = port({
      startTurn: vi.fn(async () =>
        busy ? { status: "busy" as const } : { status: "started" as const, turnId: "turn-1" },
      ),
    });
    const wakeups = service(time, journal, code);
    wakeups.start();
    const scheduled = await wakeups.forSession("code", threadId).schedule({
      kind: "cron",
      providerToolName: "CronCreate",
      cron: "*/30 * * * *",
      recurring: true,
      prompt: "Look at the queue.",
    });
    const expiresAt = wakeups.list("code", threadId)[0]?.expiresAt;
    if (scheduled.status !== "scheduled" || expiresAt === undefined) {
      throw new Error("Expected a scheduled recurring wake-up");
    }
    await time.advanceTo(Date.parse(scheduled.wakeup.nextFireAt));
    expect(code.startTurn).toHaveBeenCalledOnce();
    busy = false;
    // The busy retry comes round only after the wake-up's lifetime ended.
    await time.advanceTo(Date.parse(expiresAt) + 60_000);
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(wakeups.list("code", threadId)).toEqual([]);
    expect(journaledChanges(journal).at(-1)).toBe("ended");
  });

  it("follows a recurring wake-up to its next match after each fire", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const wakeups = service(time, journal, code);
    wakeups.start();
    const scheduled = await wakeups.forSession("code", threadId).schedule({
      kind: "cron",
      providerToolName: "CronCreate",
      cron: "*/30 * * * *",
      recurring: true,
      prompt: "Look at the queue.",
    });
    if (scheduled.status !== "scheduled") throw new Error("Expected a scheduled wake-up");
    const first = Date.parse(scheduled.wakeup.nextFireAt);
    await time.advanceTo(first);
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(wakeups.list("code", threadId)).toEqual([
      expect.objectContaining({
        status: "pending",
        nextFireAt: new Date(first + 30 * 60_000).toISOString(),
        lastTurnId: "turn-1",
      }),
    ]);
  });

  it("refuses a wake-up past the thread's cap from Settings, and holds one asked too soon", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const wakeups = service(time, journal, port(), new Date(time.now()), {
      waitingPerThread: 3,
      runMissedOnReturn: false,
    });
    wakeups.start();
    const schedule = wakeups.forSession("code", threadId);
    await expect(
      schedule.schedule({
        kind: "cron",
        providerToolName: "CronCreate",
        cron: "* * * * *",
        recurring: true,
        prompt: "Every minute.",
      }),
    ).resolves.toMatchObject({ status: "scheduled" });
    // A delay under a minute is held to one minute, as the runtime's tool says.
    await expect(
      schedule.schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 1,
        prompt: "Now.",
      }),
    ).resolves.toMatchObject({ status: "scheduled", clampedDelaySeconds: 60, wasClamped: true });
    await schedule.schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 600,
      prompt: "Check again.",
    });
    await expect(
      schedule.schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 600,
        prompt: "One too many.",
      }),
    ).resolves.toMatchObject({ status: "refused" });
    expect(wakeups.list("code", threadId)).toHaveLength(3);
    // Another thread has its own cap.
    await expect(
      wakeups.forSession("code", "83000000-0000-4000-8000-000000000002").schedule({
        kind: "delay",
        providerToolName: "ScheduleWakeup",
        delaySeconds: 600,
        prompt: "Elsewhere.",
      }),
    ).resolves.toMatchObject({ status: "scheduled" });
  });

  it("drops a purged thread's wake-ups and journals nothing after the purge", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const code = port();
    const wakeups = service(time, journal, code);
    wakeups.start();
    await wakeups.forSession("code", threadId).schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 600,
      prompt: "Later.",
    });
    wakeups.onCommittedAppend({
      events: [
        {
          eventName: "thread-retention.thread-purged@1",
          payload: {
            kind: "thread-purged",
            mode: "code",
            threadId,
            purgedAt: "2026-11-14T12:01:00.000Z",
          },
        },
      ],
    });
    expect(wakeups.list("code", threadId)).toEqual([]);
    await time.advanceTo(START + 60 * 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    // The purge already took the wake-up's events; ending it would journal
    // the purged thread's id again.
    expect(journaledChanges(journal)).toEqual(["scheduled"]);
  });

  it("lets the agent delete its own wake-up and end its delayed loop, and nobody else's", async () => {
    const time = fakeTime();
    const { journal } = openJournal(time.now);
    const wakeups = service(time, journal, port());
    wakeups.start();
    const mine = wakeups.forSession("code", threadId);
    const other = wakeups.forSession("work", threadId);
    const created = await mine.schedule({
      kind: "cron",
      providerToolName: "CronCreate",
      cron: "0 * * * *",
      recurring: false,
      prompt: "On the hour.",
    });
    if (created.status !== "scheduled") throw new Error("Expected a scheduled wake-up");
    await mine.schedule({
      kind: "delay",
      providerToolName: "ScheduleWakeup",
      delaySeconds: 120,
      prompt: "Loop.",
    });
    await expect(other.cancel(created.wakeup.id)).resolves.toMatchObject({ status: "refused" });
    await expect(mine.cancelDelayed()).resolves.toBe(1);
    await expect(mine.cancel(created.wakeup.id)).resolves.toEqual({ status: "cancelled" });
    expect(wakeups.list("code", threadId)).toEqual([]);
  });
});

describe("one-shot GitLab merge waits", () => {
  const windowId = decodeWindowId("83000000-0000-4000-8000-000000000002");
  const now = new Date(START).toISOString();
  const binding = { canonicalRoot: "/project" };
  const revisionId = "83000000-0000-4000-8000-000000000003";
  const project = decodeProject({
    id: "83000000-0000-4000-8000-000000000004",
    type: "code",
    codeAccessPersistence: "current-session",
    name: "Release",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding,
    bindingHistory: [
      {
        revisionId,
        revision: 1,
        currentBinding: binding,
        actor: { kind: "local-user", actorId: threadId },
        changedAt: now,
      },
    ],
  });
  const thread = decodeThreadWithCheckout({
    id: threadId,
    projectId: project.id,
    bindingRevisionId: revisionId,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "83000000-0000-4000-8000-000000000005",
    title: "Release",
    lifecycle: "active",
    providerInstanceId: "83000000-0000-4000-8000-000000000006",
    modelId: "test",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/audit",
      remoteName: "origin",
      proposedBaseRepository: "team/project",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const open = {
    status: "open",
    host: "gitlab.example",
    path: "team/project",
    number: 12,
    mergeRequestId: "547",
    baseBranch: "main",
  } as const;
  const merged = { ...open, status: "merged", mergeCommit: "f".repeat(40) } as const;
  const input = {
    threadId: thread.id,
    windowId,
    until: "merged",
    prompt: "Check the release.",
    base: "main",
  } as const;
  function setup() {
    const time = fakeTime();
    const { journal, connection } = openJournal(time.now);
    const code = port();
    const observeMergeWait = vi.fn<ObserveGitlabMerge>(async () => open);
    const agentLocate = vi.fn().mockResolvedValue({ status: "refused", reason: "number-required" });
    const gitlab = { agentLocate, observeMergeWait, agentWrite: vi.fn(), agentMerge: vi.fn() };
    const github = vi.fn(() => undefined);
    let currentThread = thread;
    const observer = createThreadPullRequestMergeObserver({
      enabled: (_mode, forge) => forge === "gitlab",
      readCode: () => currentThread,
      readWork: () => undefined,
      readProject: () => project,
      folderIdentity: () => "1:123",
      checkoutRoot: async () => "/worktree",
      source: github,
      remotes: vi.fn(),
      gitlab,
      signal: () => new AbortController().signal,
    });
    const service = new ThreadWakeupService({
      journal,
      clock: () => new Date(time.now()),
      uuid: () => crypto.randomUUID(),
      ports: { code, work: port() },
      schedule: time.schedule,
      unschedule: time.unschedule,
      readPullRequest: observer.readPullRequest,
      bindingCurrent: observer.bindingCurrent,
      readGitlabMerge: observer.readGitlabMerge,
    });
    service.start();
    onTestFinished(() => {
      service.stop();
      connection.close();
    });
    const watchPullRequest = vi.fn();
    const tool = createPullRequestExtendedPort({
      readThread: () => currentThread,
      resolveRepository: vi.fn(),
      refreshBoard: vi.fn(),
      refreshDetail: vi.fn(),
      mergePullRequest: vi.fn(),
      mergeStack: vi.fn(),
      setMergeWhenReady: vi.fn(),
      actions: undefined,
      gitlab: { forge: async () => "gitlab", actions: gitlab },
      links: new PullRequestLinkService({ journal, uuid: () => crypto.randomUUID() }),
      unlinkFromThread: vi.fn(),
      guides: () => undefined,
      watchPullRequest,
      mergeWatch: { resolveRepository: vi.fn(), schedule: scheduleMergeOnHost({ service }) },
    });
    const arm = async () => {
      const result = await tool.watchExtended?.({ ...input, number: 12 });
      expect(result).toMatchObject({
        isError: false,
        result: {
          status: "watching",
          forge: "gitlab",
          reference: "!12",
          wakeupId: expect.any(String),
        },
      });
      const wakeup = service.list("code", threadId)[0];
      if (!wakeup) throw new Error("Expected a recorded wait");
      return wakeup;
    };
    const events = () =>
      journal.replayAggregateType({
        aggregateType: THREAD_WAKEUP_AGGREGATE,
        afterSequence: 0,
        limit: 100,
      });
    return {
      time,
      connection,
      code,
      service,
      observeMergeWait,
      agentLocate,
      github,
      watchPullRequest,
      tool,
      arm,
      events,
      revoke: () => {
        currentThread = { ...thread, executionPolicy: "plan" };
      },
    };
  }

  it("resumes a numbered GitLab merge request once across restart without gh or a link, preserving the whole path", async () => {
    const {
      time,
      service,
      code,
      arm,
      observeMergeWait,
      agentLocate,
      github,
      watchPullRequest,
      events,
    } = setup();
    const fullPath = ["a".repeat(254), "b".repeat(255), "c".repeat(255), "d".repeat(255), "e"].join(
      "/",
    );
    observeMergeWait.mockResolvedValue({ ...open, path: fullPath });
    const wait = await arm();
    expect(wait.schedule).toMatchObject({
      forge: "gitlab",
      host: open.host,
      projectId: project.id,
      repository: fullPath,
      mergeRequestId: "547",
      number: 12,
      baseBranch: "main",
    });
    expect(wait.humanSchedule).toContain("!12");
    expect(decodeThreadWakeupList({ wakeups: [wait] }).wakeups).toEqual([wait]);
    expect(() => decodeThreadWakeupChanged(events()[0]?.payload)).toThrow();
    expect((await arm()).id).toBe(wait.id);
    expect(observeMergeWait).toHaveBeenCalledWith(
      expect.objectContaining({ windowId, projectId: project.id, threadId, number: 12 }),
    );
    expect(agentLocate).not.toHaveBeenCalled();
    expect(watchPullRequest).not.toHaveBeenCalled();
    expect(github).not.toHaveBeenCalled();
    await service.forSession("code", threadId).schedule({
      kind: "delay",
      delaySeconds: 600,
      providerToolName: "ScheduleWakeup",
      prompt: "Another task.",
    });
    service.stop();
    service.start();
    expect(service.list("code", threadId)).toHaveLength(2);
    observeMergeWait.mockResolvedValue({ ...merged, path: fullPath });
    await time.advanceTo(START + 59_999);
    expect(code.startTurn).not.toHaveBeenCalled();
    await time.advanceTo(START + 60_000);
    expect(observeMergeWait).toHaveBeenLastCalledWith(
      expect.objectContaining({
        windowId: ROUTINE_HOST_SCOPE_ID,
        expected: { host: open.host, path: fullPath, mergeRequestId: "547" },
      }),
    );
    expect(code.startTurn).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining(merged.mergeCommit),
      wait.id,
      expect.any(Function),
    );
    expect(code.startTurn).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining(input.prompt),
      wait.id,
      expect.any(Function),
    );
    service.stop();
    service.start();
    await time.advanceTo(START + 120_000);
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(events().at(-1)?.payload).toMatchObject({
      wakeup: { detail: expect.stringContaining(`!12 merged at commit ${merged.mergeCommit}.`) },
    });
    expect(events().map((event) => event.eventName)).toEqual([
      "thread-wakeup.changed@2",
      THREAD_WAKEUP_CHANGED,
      "thread-wakeup.changed@2",
    ]);
    service.stop();
  });

  it("requires a single branch merge request when the number is omitted", async () => {
    const { tool, agentLocate, observeMergeWait } = setup();
    expect(await tool.watchExtended?.(input)).toMatchObject({ isError: true });
    expect(observeMergeWait).not.toHaveBeenCalled();
    agentLocate.mockResolvedValue({
      status: "found",
      number: 12,
      path: open.path,
      host: open.host,
      forgeId: open.mergeRequestId,
      url: "https://gitlab.example:8443/team/project/-/merge_requests/12",
      headBranch: "feature/audit",
    });
    observeMergeWait.mockResolvedValueOnce({ ...open, mergeRequestId: "548" });
    expect(await tool.watchExtended?.(input)).toMatchObject({ isError: true });
    expect(await tool.watchExtended?.(input)).toMatchObject({
      isError: false,
      result: { number: 12, repository: open.path },
    });
    expect(observeMergeWait).toHaveBeenCalledWith(
      expect.objectContaining({
        number: 12,
        expected: { host: open.host, path: open.path, mergeRequestId: "547" },
      }),
    );
  });

  it.each([
    { host: "other.example" },
    { path: "other/project" },
    { number: 13 },
    { mergeRequestId: "548" },
    { baseBranch: "release" },
    { status: "closed" as const },
  ])("ends without a turn when the observed merge no longer matches %o", async (change) => {
    const { arm, observeMergeWait, code, time, service } = setup();
    await arm();
    observeMergeWait.mockResolvedValue({ ...merged, ...change });
    await time.advanceTo(START + 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(service.list("code", threadId)).toEqual([]);
    expect(time.pendingTimers()).toBe(0);
  });

  it("waits for real merge evidence and checks again when the thread was busy", async () => {
    const { arm, code, observeMergeWait, time, service } = setup();
    const wait = await arm();
    observeMergeWait
      .mockResolvedValueOnce({ ...merged, mergeCommit: "missing" })
      .mockResolvedValue(merged);
    const startTurn = vi.mocked(code.startTurn);
    startTurn.mockResolvedValueOnce({ status: "busy" });
    await time.advanceTo(START + 60_000);
    expect(startTurn).not.toHaveBeenCalled();
    await time.advanceTo(START + 120_000);
    await time.advanceTo(START + 135_000);
    expect(startTurn).toHaveBeenCalledOnce();
    await time.advanceTo(START + 180_000);
    expect(startTurn.mock.calls.map((call) => call[2])).toEqual([wait.id, wait.id]);
    expect(service.list("code", threadId)).toHaveLength(0);
  });

  it("backs off while rate limited and ignores a late merge after Stop", async () => {
    const { arm, service, observeMergeWait, code, time } = setup();
    const wait = await arm();
    const pending = Promise.withResolvers<typeof merged>();
    observeMergeWait
      .mockResolvedValueOnce({
        status: "unavailable",
        reason: "rate-limited",
        retryAfterSeconds: 120,
      })
      .mockImplementation(() => pending.promise);
    await time.advanceTo(START + 60_000);
    await time.advanceTo(START + 120_000);
    expect(observeMergeWait).toHaveBeenCalledTimes(2);
    await time.advanceTo(START + 180_000);
    expect(observeMergeWait).toHaveBeenCalledTimes(3);
    service.cancel(wait.id);
    pending.resolve(merged);
    await flush();
    service.stop();
    service.start();
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(time.pendingTimers()).toBe(0);
  });

  it("leaves an imported merge wait missed until Run now verifies the merge", async () => {
    const { arm, service, observeMergeWait, connection, events, time, code } = setup();
    const wait = await arm();
    service.stop();
    expect(
      settleOctantInFlightWork({
        connection,
        registry: createPhase1RuntimeRegistries().events,
        clock: () => now,
        uuid: () => crypto.randomUUID(),
        importId: crypto.randomUUID(),
      }),
    ).toBe(1);
    service.start();
    expect(service.read(wait.id)?.status).toBe("missed");
    await time.advanceTo(START + 60_000);
    expect(observeMergeWait).toHaveBeenCalledOnce();
    expect(await service.runMissed(wait.id)).toMatchObject({ kind: "thread-wakeup-refused" });
    expect(observeMergeWait).toHaveBeenCalledTimes(2);
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(time.pendingTimers()).toBe(0);
    observeMergeWait.mockResolvedValue(merged);
    expect(await service.runMissed(wait.id)).toMatchObject({
      kind: "thread-wakeup-updated",
      wakeup: { endedReason: "fired" },
    });
    expect(code.startTurn).toHaveBeenCalledOnce();
    expect(events().every((event) => event.eventName === "thread-wakeup.changed@2")).toBe(true);
  });

  it("drops a merge returned after the thread loses access", async () => {
    const { arm, revoke, observeMergeWait, code, time } = setup();
    await arm();
    observeMergeWait.mockImplementation(async () => {
      revoke();
      return merged;
    });
    await time.advanceTo(START + 60_000);
    expect(code.startTurn).not.toHaveBeenCalled();
    expect(time.pendingTimers()).toBe(0);
  });
});
